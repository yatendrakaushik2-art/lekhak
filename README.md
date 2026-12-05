# Lekhak

Offline audio-to-text web app (PWA) for Android. Whisper runs fully on the phone through Transformers.js, so no audio ever leaves the device. An optional "Clean with Claude" step sends only the finished text to the Anthropic API when you are online.

## Features

- Transcribe audio or video files with Whisper Large v3 Turbo (Hindi + English), full Large v3, or the experimental Parakeet v2 (English)
- Works offline after the first model download (model cached in the browser, app shell cached by a service worker)
- Long files are processed in 5 minute slices with progress and a Stop button that keeps partial text
- Copy, download as .txt, or save transcripts inside the app
- Optional cleanup, summary or study notes through the Claude API (needs internet and your own API key)

## Files

| File | Purpose |
|---|---|
| `index.html` | UI and all app logic (module script) |
| `worker.js` | Web Worker: loads the model and transcribes off the main thread, retries dropped downloads |
| `sw.js` | Service worker: caches app shell and the Transformers.js library |
| `manifest.webmanifest` | Makes the app installable |
| `icon.svg` | App icon |

## How it works

1. `decode()` resamples the file to 16 kHz mono with `AudioContext`.
2. `getModel()` loads `automatic-speech-recognition` from Hugging Face (WebGPU if available, otherwise WASM) and caches the weights in the browser Cache API.
3. The audio is split into 5 minute slices, each transcribed with 30 s chunks and 5 s stride.
4. The cleanup button calls `POST /v1/messages` directly from the browser with the `anthropic-dangerous-direct-browser-access` header.

## Deploy (GitHub Pages)

Settings > Pages > Deploy from branch > `main` / root. Open the Pages link in Chrome on the phone, then menu > Install app. Open it once online and run one short transcription so the model is cached before going offline.

## Security notes

- The API key is typed into the app and kept in this browser's localStorage only. Never commit a key.
- Use a key with a spending limit. Anyone with access to the phone's browser profile can read it.

## Limits

- Whisper still mishears rare drug names and doses; always check doses against the audio and use the Claude cleanup step.
- Very long files need enough RAM to hold the decoded audio (about 230 MB per hour).
- Model sizes: Large v3 Turbo ~1.6 GB (WebGPU, fp16), full Large v3 ~3.5 GB, Parakeet v2 ~2.5 GB.
- Full Whisper large-v3 (~3.5 GB): fp32 encoder on WebGPU, int8 decoder on CPU, so it is the slowest option.

## Changelog

- Removed the tiny, base and small models (and their saved files) to keep the app light. WebGPU is required.
- Model and transcription moved to a Web Worker (no UI freeze); downloads retry on a dropped connection; screen stays on while working; storage marked persistent.
- Turbo now loads fp16 encoder + q4 decoder first (the setup used by the official Transformers.js demo) and remembers whichever setup works.
