# Lekhak

Offline audio-to-text web app (PWA) for Android. Speech recognition runs fully on the phone, so no audio ever leaves the device. An optional "Clean with Claude" step sends only the finished text to the Anthropic API when you are online.

## Model

One model only: **Parakeet Ultra**, moondream's further-trained version of NVIDIA Parakeet TDT 0.6B v3 (ONNX export: [`Olicorne/parakeet-tdt-0.6b-v3-ultra-onnx`](https://huggingface.co/Olicorne/parakeet-tdt-0.6b-v3-ultra-onnx)), run with [parakeet.js](https://github.com/ysdede/parakeet.js) 1.4.4 on ONNX Runtime Web.

Why this model: among open models that can run inside a phone browser, Parakeet is the most accurate on English, and the Ultra fine-tune beats the original v3. Larger open models (Qwen3-ASR 1.7B, Nemotron 3.5 Transcribe) need a server GPU or have no browser runtime.

| Setup | Encoder | Decoder | Download | Used when |
|---|---|---|---|---|
| GPU (default) | `fp16/encoder-model.fp16.onnx` on WebGPU | `fp32/decoder_joint-model.onnx` on CPU | ~1.3 GB | WebGPU with `shader-f16` is available |
| CPU (fallback) | `int8/encoder-model.int8.onnx` on WASM | same | ~0.7 GB | GPU setup missing or fails to start |

Model files are saved in Cache Storage (`lekhak-models`) by `worker.js`: each file is streamed straight into the cache, read back as a blob URL, and only re-downloaded if it is missing. A file the repo does not have is remembered as missing, so an offline start needs no network. The service worker never deletes `lekhak-models`.

The working setup is remembered (`localStorage` key `cfg:ultra`). If the GPU setup fails, its downloaded encoder is deleted before the CPU one is fetched.

Language: English (plus 24 European languages). **No Hindi**: the odd Hindi word comes out garbled; use the Claude cleanup to fix it.

## Features

- Transcribe audio or video files offline after the first model download
- Long files are processed in 5 minute slices with progress and a Stop button that keeps partial text
- Copy, download as .txt, or save transcripts inside the app
- Optional cleanup, summary or study notes through the Claude API (Sonnet 5.5; needs internet and your own API key). Cleanup fixes sound-alike medical terms and marks each fix as `[was: ...]`, never changes numbers or doses, and flags unusual doses as `[check dose: ...]`

## Files

| File | Purpose |
|---|---|
| `index.html` | UI and all app logic (module script), one-time cleanup of old model files |
| `worker.js` | Web Worker: downloads and starts Parakeet Ultra, transcribes off the main thread, retries dropped downloads |
| `sw.js` | Service worker: caches the app shell and CDN libraries (model weights are not touched) |
| `manifest.webmanifest` | Makes the app installable |
| `icon.svg` | App icon |

## How it works

1. `decode()` resamples the file to 16 kHz mono with `AudioContext` and normalises quiet recordings.
2. The worker loads the model files from Cache Storage (downloading them the first time) and builds the model with parakeet.js `fromUrls`.
3. Each 5 minute slice goes through `transcribeLongAudio`.
4. The cleanup button calls `POST /v1/messages` directly from the browser with the `anthropic-dangerous-direct-browser-access` header.

## Deploy (GitHub Pages)

Settings > Pages > Deploy from branch > `main` / root. Open the Pages link in Chrome on the phone, then menu > Install app. Open it once online and run one short transcription so the model is cached before going offline.

## Security notes

- The API key is typed into the app and kept in this browser's localStorage only. Never commit a key.
- Use a key with a spending limit. Anyone with access to the phone's browser profile can read it.

## Limits

- Drug names and doses can still be misheard; always check doses against the audio and use the Claude cleanup step.
- Very long files need enough RAM to hold the decoded audio (about 230 MB per hour).

## Versions

The version shows next to the app title (for example `v1.4 · 6 Dec 2026`). If it still shows an older number after an update, reload the app once while online.

To release: raise `APP_VERSION` and `APP_DATE` in `index.html`, set `CACHE` in `sw.js` to `lekhak-v<version>`, and add a changelog line.

## Changelog

- **v1.6** (6 Dec 2026): Cleanup keeps any word that already fits instead of swapping it for a likelier one, treats 'commas'/'commercial' as spoken commas, and never drops small words while fixing a phrase.
- **v1.5** (6 Dec 2026): Cleanup applies spoken dictation commands (full stop, new paragraph, bold, underlined, brackets, slash), uses letter-by-letter spellings, keeps only self-corrected words, restores full names, flags fewer correct words, and marks contradicting negations (e.g. incompatible vs compatible) as `[check: ...]`.
- **v1.4** (6 Dec 2026): Version label in the header. Fixed the model downloading again on every start: files now live in Cache Storage instead of parakeet.js's IndexedDB cache, which could not hold the 1.2 GB encoder; the service worker no longer deletes the model cache; old IndexedDB copy removed once.
- **v1.3** (6 Dec 2026): Cleanup moved from Haiku to Sonnet 5.5; it fixes clear medical sound-alikes (marked `[was: ...]`) and flags unusual doses instead of leaving obvious errors as `[?]`.
- **v1.2** (6 Dec 2026): Parakeet Ultra is now the only model. Removed Whisper Large v3 Turbo, Whisper Large v3 and Parakeet v2, the language picker, and (one time, on first open) every saved file and setting of those models.
- **v1.1** (6 Dec 2026): Model moved to a Web Worker; auto-retry downloads; screen wake lock; persistent storage; removed tiny/base/small Whisper.
- **v1.0** (6 Dec 2026): First release with Whisper in the browser and Clean with Claude.
