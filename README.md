# NOKNO

Multiplayer real-time knocking app with robust WebSocket signaling.

## Features

- Room-based presence
- Real-time knock messages with multiple sound types
- Automatic reconnection with exponential backoff
- Heartbeat + stale connection cleanup
- Zero external assets (Web Audio API sounds)
- Single Node.js process — perfect for Railway

## Local run

```bash
npm install
npm start
```

Open http://localhost:8080

## Deploy to Railway

1. Push this folder to a GitHub repo
2. Create new project on Railway → Deploy from GitHub
3. Railway will auto-detect Node.js and run `npm start`
4. It binds to `process.env.PORT` automatically

That's it. No Procfile or extra config needed.

## Integration notes

The signaling client (`NoknoSignaling` class in `public/app.js`) is the integration point.

Your existing NOKNO core can:

- Call `signaling.join(roomName)`
- Call `signaling.knock(payload)`
- Listen with `signaling.on('knock', handler)` and `signaling.on('presence', handler)`

The server treats `knock` as a generic broadcast message, so you can extend the payload freely.
