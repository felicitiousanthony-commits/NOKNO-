import { WebSocketServer } from 'ws';
import { randomUUID } from 'crypto';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PORT = process.env.PORT || 8080;

const server = createServer((req, res) => {
  let path = join(__dirname, 'public', req.url === '/' ? 'index.html' : req.url);
  if (!existsSync(path)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = extname(path);
  const types = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.png': 'image/png',
    '.jpg': 'image/jpeg'
  };
  res.writeHead(200, { 'Content-Type': types[ext] || 'text/plain' });
  res.end(readFileSync(path));
});

const wss = new WebSocketServer({ server });

const rooms = new Map();
const clients = new Map();

wss.on('connection', (ws) => {
  const clientId = randomUUID().slice(0, 8);
  clients.set(ws, { id: clientId, room: null, lastPing: Date.now() });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }

    const client = clients.get(ws);
    if (!client) return;

    switch (msg.type) {
      case 'ping':
        client.lastPing = Date.now();
        ws.send(JSON.stringify({ type: 'pong' }));
        break;

      case 'join':
        leaveRoom(ws);
        client.room = msg.room || 'lobby';
        if (!rooms.has(client.room)) rooms.set(client.room, new Set());
        rooms.get(client.room).add(ws);
        ws.send(JSON.stringify({ type: 'joined', id: client.id, room: client.room }));
        broadcastPresence(client.room);
        break;

      case 'knock':
        if (client.room) {
          broadcast(client.room, {
            type: 'knock',
            from: client.id,
            payload: msg.payload || {}
          }, ws);
        }
        break;

      case 'leave':
        leaveRoom(ws);
        break;
    }
  });

  ws.on('close', () => {
    leaveRoom(ws);
    clients.delete(ws);
  });

  ws.on('error', () => {
    leaveRoom(ws);
    clients.delete(ws);
  });
});

function leaveRoom(ws) {
  const client = clients.get(ws);
  if (!client?.room) return;
  const room = rooms.get(client.room);
  if (room) {
    room.delete(ws);
    if (room.size === 0) rooms.delete(client.room);
    else broadcastPresence(client.room);
  }
  client.room = null;
}

function broadcast(roomId, message, exclude = null) {
  const room = rooms.get(roomId);
  if (!room) return;
  const data = JSON.stringify(message);
  for (const clientWs of room) {
    if (clientWs !== exclude && clientWs.readyState === 1) {
      clientWs.send(data);
    }
  }
}

function broadcastPresence(roomId) {
  const room = rooms.get(roomId);
  if (!room) return;
  const presence = Array.from(room)
    .map(ws => clients.get(ws)?.id)
    .filter(Boolean);
  broadcast(roomId, { type: 'presence', payload: presence });
}

// Stale connection cleaner
setInterval(() => {
  const now = Date.now();
  for (const [ws, client] of clients) {
    if (now - client.lastPing > 45000) {
      ws.terminate();
    }
  }
}, 15000);

server.listen(PORT, () => {
  console.log(`NOKNO server listening on port ${PORT}`);
});
