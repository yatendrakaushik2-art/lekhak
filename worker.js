// Lekhak worker: loads Parakeet Ultra and transcribes off the main thread,
// so the page stays responsive while the phone is working.
//
// Model: moondream's Parakeet Ultra (a further-trained NVIDIA Parakeet TDT 0.6B v3),
// ONNX export by Olicorne. Runtime: parakeet.js (ONNX Runtime Web).
// Files are cached in IndexedDB by parakeet.js, so after the first download it works offline.
import { fromUrls, getModelFile } from "https://cdn.jsdelivr.net/npm/parakeet.js@1.4.4/+esm";

const REPO = "Olicorne/parakeet-tdt-0.6b-v3-ultra-onnx";

// Setups to try, best first. The one that works is remembered by the page.
// 0: fp16 encoder on the phone GPU (fast, needs WebGPU with shader-f16).
// 1: int8 encoder on the CPU (slower, works on any phone).
const SETUPS = [
  { name: "GPU", backend: "webgpu-hybrid", sub: "fp16", file: "encoder-model.fp16.onnx", needsGpu: true },
  { name: "CPU", backend: "wasm", sub: "int8", file: "encoder-model.int8.onnx", needsGpu: false },
];

let model = null, curCfg = -1;

const NET = /network|fetch|load failed|timeout|timed out|ERR_|aborted|connection/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const say = text => self.postMessage({ type: "status", text });
const msgOf = e => String((e && e.message) || e);

// A dropped connection retries by itself. Files that finished are already saved, so only the broken one restarts.
async function withRetry(fn) {
  const waits = [2, 5, 10, 20, 30];
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) {
      if (!NET.test(msgOf(e)) || i >= waits.length) throw e;
      say("Connection dropped. Retrying in " + waits[i] + " s (try " + (i + 1) + " of " + waits.length + ")...");
      await sleep(waits[i] * 1000);
    }
  }
}

// Progress by bytes over all files, sent at most three times a second so the page never stutters.
function makeProgress() {
  const files = {}; let last = 0;
  return d => {
    files[d.file] = [d.loaded || 0, d.total || 0];
    const now = Date.now(); if (now - last < 300) return; last = now;
    let l = 0, t = 0; for (const k in files) { l += files[k][0]; t += files[k][1]; }
    const mb = x => Math.round(x / 1048576);
    self.postMessage({ type: "progress", p: t ? l / t : 0, text: "Downloading model: " + mb(l) + " of " + mb(t) + " MB" });
  };
}

const get = (sub, file, progress) => withRetry(() => getModelFile(REPO, file, { subfolder: sub, progress }));
// Some exports keep weights in a ".data" file next to the graph; a missing one just means "not needed".
const getOptional = async (sub, file, progress) => {
  try { return await get(sub, file, progress); }
  catch (e) { if (/40[34]/.test(msgOf(e))) return null; throw e; }
};

async function gpuHasF16() {
  try { const a = await self.navigator.gpu?.requestAdapter(); return !!a && a.features.has("shader-f16"); }
  catch { return false; }
}

async function loadSetup(s) {
  const progress = makeProgress();
  const encoderUrl = await get(s.sub, s.file, progress);
  const encoderDataUrl = await getOptional(s.sub, s.file + ".data", progress);
  // fp32 decoder for best quality; the small int8 one if the fp32 file is not there.
  let decSub = "fp32", decFile = "decoder_joint-model.onnx";
  let decoderUrl = await getOptional(decSub, decFile, progress);
  if (!decoderUrl) { decSub = "int8"; decFile = "decoder_joint-model.int8.onnx"; decoderUrl = await get(decSub, decFile, progress); }
  const decoderDataUrl = await getOptional(decSub, decFile + ".data", progress);
  const tokenizerUrl = await get("", "vocab.txt", progress);
  say("Starting the model...");
  return fromUrls({
    encoderUrl, encoderDataUrl, decoderUrl, decoderDataUrl, tokenizerUrl,
    filenames: { encoder: s.file, decoder: decFile },
    backend: s.backend, preprocessorBackend: "js", nMels: 128,
  });
}

// Removes a downloaded encoder this phone cannot use, so it does not sit in storage.
function forget(s) {
  return new Promise(res => {
    const req = indexedDB.open("parakeet-cache-db", 1);
    req.onerror = () => res();
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("file-store")) { db.close(); return res(); }
      const tx = db.transaction("file-store", "readwrite"), st = tx.objectStore("file-store");
      st.openCursor().onsuccess = ev => {
        const c = ev.target.result; if (!c) return;
        if (String(c.key).includes("-" + s.sub + "-" + s.file)) c.delete();
        c.continue();
      };
      tx.oncomplete = tx.onerror = () => { db.close(); res(); };
    };
  });
}

async function load(cfgIdx) {
  if (model) return curCfg;
  const gpuOk = await gpuHasF16();
  const first = cfgIdx >= 0 && cfgIdx < SETUPS.length ? cfgIdx : 0;
  const order = [first, ...SETUPS.map((_, i) => i).filter(i => i !== first)]
    .filter(i => !SETUPS[i].needsGpu || gpuOk);
  let lastErr;
  for (const i of order) {
    const s = SETUPS[i];
    try {
      say("Loading Parakeet Ultra (" + s.name + "). The first time it downloads the model, please keep the screen on...");
      model = await loadSetup(s);
      curCfg = i;
      return i;
    } catch (e) {
      lastErr = e; model = null;
      if (NET.test(msgOf(e))) throw e; // still no connection after all retries: do not start a different download
      await forget(s);
      if (i !== order[order.length - 1]) say("That setup did not start on this phone. Trying the CPU version...");
    }
  }
  throw lastErr || new Error("The model could not start on this phone.");
}

async function run(pcm) {
  if (!model) throw new Error("Model is not loaded.");
  const r = await model.transcribeLongAudio(pcm, 16000, {});
  return (r && (r.text ?? r.utterance_text)) || "";
}

self.onmessage = async e => {
  const m = e.data;
  try {
    if (m.type === "load") self.postMessage({ type: "done", cfg: await load(m.cfg) });
    else if (m.type === "run") self.postMessage({ type: "done", text: await run(m.pcm) });
  } catch (err) {
    self.postMessage({ type: "error", message: msgOf(err) });
  }
};
