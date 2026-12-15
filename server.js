import { WebSocketServer } from 'ws';
import { randomUUID, createHash } from 'crypto';
import { createServer } from 'http';
import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'fs';
import { join, extname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PORT = process.env.PORT || 8080;
const DATA_FILE = join(__dirname, 'data.json');

// Simple in-memory + file persistence
let db = { users: {}, posts: [], sessions: {} };
if (existsSync(DATA_FILE)) {
  try { db = JSON.parse(readFileSync(DATA_FILE, 'utf8')); } catch {}
}
function save() {
  writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

function hash(pw) {
  return createHash('sha256').update(pw).digest('hex');
}

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  // API routes
  if (url.pathname.startsWith('/api/')) {
    res.setHeader('Content-Type', 'application/json');
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      try {
        const data = body ? JSON.parse(body) : {};
        handleApi(req, res, url, data);
      } catch (e) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: 'Bad request' }));
      }
    });
    return;
  }

  // Static files
  let path = join(__dirname, 'public', url.pathname === '/' ? 'index.html' : url.pathname);
  if (!existsSync(path)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = extname(path);
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  res.writeHead(200, { 'Content-Type': types[ext] || 'text/plain' });
  res.end(readFileSync(path));
});

function handleApi(req, res, url, data) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  const user = token ? db.sessions[token] : null;

  if (url.pathname === '/api/register' && req.method === 'POST') {
    const { username, password, name } = data;
    if (!username || !password || db.users[username]) {
      res.writeHead(400);
      return res.end(JSON.stringify({ error: 'Invalid or taken username' }));
    }
    db.users[username] = { username, name: name || username, password: hash(password), created: Date.now() };
    const t = randomUUID();
    db.sessions[t] = username;
    save();
    res.end(JSON.stringify({ token: t, user: { username, name: db.users[username].name } }));
    return;
  }

  if (url.pathname === '/api/login' && req.method === 'POST') {
    const { username, password } = data;
    const u = db.users[username];
    if (!u || u.password !== hash(password)) {
      res.writeHead(401);
      return res.end(JSON.stringify({ error: 'Invalid credentials' }));
    }
    const t = randomUUID();
    db.sessions[t] = username;
    save();
    res.end(JSON.stringify({ token: t, user: { username, name: u.name } }));
    return;
  }

  if (url.pathname === '/api/me' && req.method === 'GET') {
    if (!user) { res.writeHead(401); return res.end(JSON.stringify({ error: 'Unauthorized' })); }
    const u = db.users[user];
    res.end(JSON.stringify({ username: u.username, name: u.name }));
    return;
  }

  if (url.pathname === '/api/posts' && req.method === 'GET') {
    const posts = db.posts.slice().reverse().slice(0, 50).map(p => ({
      ...p,
      authorName: db.users[p.author]?.name || p.author
    }));
    res.end(JSON.stringify(posts));
    return;
  }

  if (url.pathname === '/api/posts' && req.method === 'POST') {
    if (!user) { res.writeHead(401); return res.end(JSON.stringify({ error: 'Unauthorized' })); }
    const post = {
      id: randomUUID().slice(0, 8),
      author: user,
      text: data.text || '',
      likes: [],
      comments: [],
      created: Date.now()
    };
    db.posts.push(post);
    save();
    // Broadcast via WebSocket would go here in full version
    res.end(JSON.stringify(post));
    return;
  }

  if (url.pathname.startsWith('/api/posts/') && url.pathname.endsWith('/like') && req.method === 'POST') {
    if (!user) { res.writeHead(401); return res.end(JSON.stringify({ error: 'Unauthorized' })); }
    const id = url.pathname.split('/')[3];
    const post = db.posts.find(p => p.id === id);
    if (!post) { res.writeHead(404); return res.end(JSON.stringify({ error: 'Not found' })); }
    if (!post.likes.includes(user)) post.likes.push(user);
    else post.likes = post.likes.filter(u => u !== user);
    save();
    res.end(JSON.stringify(post));
    return;
  }

  if (url.pathname.startsWith('/api/posts/') && url.pathname.endsWith('/comment') && req.method === 'POST') {
    if (!user) { res.writeHead(401); return res.end(JSON.stringify({ error: 'Unauthorized' })); }
    const id = url.pathname.split('/')[3];
    const post = db.posts.find(p => p.id === id);
    if (!post) { res.writeHead(404); return res.end(JSON.stringify({ error: 'Not found' })); }
    post.comments.push({ author: user, text: data.text || '', created: Date.now() });
    save();
    res.end(JSON.stringify(post));
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: 'Not found' }));
}

const wss = new WebSocketServer({ server });
const clients = new Map();

wss.on('connection', (ws) => {
  const id = randomUUID().slice(0, 8);
  clients.set(ws, { id, lastPing: Date.now() });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const client = clients.get(ws);
    if (msg.type === 'ping') {
      client.lastPing = Date.now();
      ws.send(JSON.stringify({ type: 'pong' }));
    }
  });

  ws.on('close', () => clients.delete(ws));
});

setInterval(() => {
  const now = Date.now();
  for (const [ws, c] of clients) {
    if (now - c.lastPing > 45000) ws.terminate();
  }
}, 15000);

server.listen(PORT, () => {
  console.log(`NOKNO server listening on port ${PORT}`);
});
