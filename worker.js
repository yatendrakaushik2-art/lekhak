// Lekhak worker: loads the speech model and transcribes off the main thread,
// so the page stays responsive while the phone is working.
import { pipeline, env } from "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.5.1";
env.allowLocalModels = false;
env.useBrowserCache = true;

let asr = null, key = null, curCfg = 0;

// Setups to try for each Whisper model, best first. The one that works is remembered by the page.
const CONFIGS = {
  "onnx-community/whisper-large-v3-turbo": [
    { device: "webgpu", dtype: { encoder_model: "fp16", decoder_model_merged: "q4" } },
    { device: "webgpu", dtype: { encoder_model: "fp32", decoder_model_merged: "q4" } },
    { device: "webgpu", dtype: { encoder_model: "fp16", decoder_model_merged: "fp16" } },
  ],
  "Xenova/whisper-large-v3": [
    // Only a compressed decoder is published; it runs on the CPU while the encoder uses the GPU.
    { device: { encoder_model: "webgpu", decoder_model_merged: "wasm" },
      dtype: { encoder_model: "fp32", decoder_model_merged: "q8" },
      use_external_data_format: { encoder_model: true } },
  ],
};

const NET = /network|fetch|load failed|timeout|timed out|ERR_|aborted|connection/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const say = text => self.postMessage({ type: "status", text });
const msgOf = e => String((e && e.message) || e);

// Progress by bytes over all files, sent at most three times a second so the page never stutters.
function makeProgress() {
  const files = {}; let last = 0;
  return d => {
    if (d.status !== "progress" || !d.file) return;
    files[d.file] = [d.loaded || 0, d.total || 0];
    const now = Date.now(); if (now - last < 300) return; last = now;
    let l = 0, t = 0; for (const k in files) { l += files[k][0]; t += files[k][1]; }
    const mb = x => Math.round(x / 1048576);
    self.postMessage({ type: "progress", p: t ? l / t : 0, text: "Loading model files: " + mb(l) + " of " + mb(t) + " MB" });
  };
}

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

async function load(id, cfgIdx) {
  if (asr && key === id) return curCfg;
  if (asr && asr.dispose) { try { await asr.dispose(); } catch {} }
  asr = null; key = null;
  if (!self.navigator.gpu) throw new Error("This model needs WebGPU, which this browser does not offer.");

  if (id.startsWith("parakeet:")) {
    say("Loading Parakeet. The first time it downloads about 2.5 GB and shows no percentage, please wait...");
    const lib = await withRetry(() => import("https://cdn.jsdelivr.net/npm/parakeet.js/+esm"));
    const model = await withRetry(() => lib.fromHub(id.slice(9), { backend: "webgpu", encoderQuant: "fp32", decoderQuant: "int8", preprocessorBackend: "js" }));
    asr = { parakeet: model };
    key = id; curCfg = 0;
    return 0;
  }

  const cfgs = CONFIGS[id];
  if (!cfgs) throw new Error("Unknown model: " + id);
  const first = cfgIdx >= 0 && cfgIdx < cfgs.length ? cfgIdx : 0;
  const order = [first, ...cfgs.map((_, i) => i).filter(i => i !== first)];
  let lastErr;
  for (const i of order) {
    try {
      asr = await withRetry(() => pipeline("automatic-speech-recognition", id, { ...cfgs[i], progress_callback: makeProgress() }));
      key = id; curCfg = i;
      return i;
    } catch (e) {
      lastErr = e;
      if (NET.test(msgOf(e))) throw e; // still no connection after all retries: do not start a different download
      if (i !== order[order.length - 1]) say("That setup did not start. Trying another...");
    }
  }
  throw lastErr;
}

async function run(pcm, opts) {
  if (!asr) throw new Error("Model is not loaded.");
  if (asr.parakeet) {
    const m = asr.parakeet;
    if (m.transcribeLongAudio) {
      const r = await m.transcribeLongAudio(pcm, 16000, { returnTimestamps: true });
      return r.text ?? r.utterance_text ?? "";
    }
    const r = await m.transcribe(pcm, 16000, {});
    return r.utterance_text ?? r.text ?? "";
  }
  // Short overlapping windows and timestamp mode skip less speech.
  // The repeat limit stops a word looping forever; it is long enough not to touch normal repeated phrases.
  const r = await asr(pcm, {
    chunk_length_s: 20, stride_length_s: 6, return_timestamps: true, no_repeat_ngram_size: 10,
    language: opts.language, task: "transcribe",
  });
  return r.text || "";
}

self.onmessage = async e => {
  const m = e.data;
  try {
    if (m.type === "load") self.postMessage({ type: "done", cfg: await load(m.id, m.cfg) });
    else if (m.type === "run") self.postMessage({ type: "done", text: await run(m.pcm, m.opts || {}) });
  } catch (err) {
    self.postMessage({ type: "error", message: msgOf(err) });
  }
};
