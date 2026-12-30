# Simple Lists Sync & Signaling Server

A lightweight, self-hostable Node.js WebSocket server that combines:
1. **Persistent JSON Sync**: Stores each room's merged lists in a clean, readable JSON file (`<DATA_DIR>/<roomId>.json`) with atomic writes and rolling daily backups (`<DATA_DIR>/backups/`).
2. **WebRTC P2P Signaling**: Optional in-memory peer discovery and SDP/ICE routing on the exact same URL & port.

## Features

- **Single URL**: One endpoint handles both persistent server sync and WebRTC signaling.
- **Simple JSON Files**: Human-readable per-room JSON files with atomic temp-file + rename persistence.
- **Room Auth Verification**: Verifies the derived `roomAuthToken` (stored as a SHA-256 hash) so multiple rooms stay isolated.
- **Deterministic LWW Merging**: Identical Last-Write-Wins rules as the Simple Lists app (including folder & item tombstones).
- **Daily Rolling Backups**: Keeps up to 14 daily snapshots per room automatically.
- **HTTPS / Tailscale Ready**: Includes CORS + Private Network Access headers and a `/health` endpoint.

## Running Locally

```bash
cd signaling-server
npm install
DATA_DIR=./data PORT=8080 npm start
```

## Running with Docker

```bash
docker build -t simple-lists-server ./signaling-server
docker run -d \
  --name simple-lists-server \
  --restart unless-stopped \
  -p 8080:8080 \
  -v /path/to/simplelists-data:/app/data \
  simple-lists-server
```

## Using over Tailscale (HTTPS/WSS for Browsers & Android)

If you access Simple Lists via an HTTPS browser (e.g. GitHub Pages), browsers require `wss://` / `https://`. With Tailscale, one command exposes your local port 8080 with automatic TLS:

```bash
tailscale serve --bg 8080
```

Then enter `https://<your-machine>.<your-tailnet>.ts.net` (or `wss://...`) as your **Sync Server URL** in the app's Settings — and use **Pair Device (QR Code)** to copy the setup onto your phone in one scan!

## Tests

```bash
cd signaling-server
npm test
```
