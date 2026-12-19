import { WebSocketServer } from 'ws';
import { randomUUID, createHash } from 'crypto';
import { createServer } from 'http';
import { readFileSync, existsSync, mkdirSync } from 'fs';
import { join, extname } from 'path';
import { fileURLToPath } from 'url';

const root = fileURLToPath(new URL('.', import.meta.url));
const PORT = process.env.PORT || 8080;
const users = new Map();
const sessions = new Map();
const posts = [];
const hash = p => createHash('sha256').update(p).digest('hex');

mkdirSync(join(root, 'public'), { recursive: true });

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith('/api/')) {
    res.setHeader('Content-Type', 'application/json');
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      try { handle(req, res, url, body ? JSON.parse(body) : {}); }
      catch (e) { res.writeHead(500).end(JSON.stringify({ error: e.message })); }
    });
    return;
  }
  let file = join(root, 'public', url.pathname === '/' ? 'index.html' : url.pathname);
  if (!existsSync(file)) file = join(root, 'public', 'index.html');
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
  res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'text/html' });
  res.end(readFileSync(file));
});

function handle(req, res, url, data) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  const uid = token ? sessions.get(token) : null;
  const me = uid ? users.get(uid) : null;

  if (url.pathname === '/api/register' && req.method === 'POST') {
    const { username, password, name } = data;
    if (!username || !password) return res.writeHead(400).end(JSON.stringify({ error: 'Username and password required' }));
    for (const u of users.values()) {
      if (u.username.toLowerCase() === username.toLowerCase()) return res.writeHead(400).end(JSON.stringify({ error: 'Username taken' }));
    }
    const id = randomUUID();
    const user = { id, username, name: name || username, password: hash(password), is_owner: username.toLowerCase() === 'felicitious' };
    users.set(id, user);
    const t = randomUUID();
    sessions.set(t, id);
    return res.end(JSON.stringify({ token: t, user }));
  }
  if (url.pathname === '/api/login' && req.method === 'POST') {
    let found = null;
    for (const u of users.values()) {
      if (u.username.toLowerCase() === (data.username || '').toLowerCase() && u.password === hash(data.password || '')) found = u;
    }
    if (!found) return res.writeHead(401).end(JSON.stringify({ error: 'Invalid login' }));
    const t = randomUUID();
    sessions.set(t, found.id);
    return res.end(JSON.stringify({ token: t, user: found }));
  }
  if (url.pathname === '/api/me') {
    if (!me) return res.writeHead(401).end(JSON.stringify({ error: 'Not logged in' }));
    return res.end(JSON.stringify(me));
  }
  if (url.pathname === '/api/feed') return res.end(JSON.stringify(posts.slice().reverse()));
  if (url.pathname === '/api/post' && req.method === 'POST' && me) {
    posts.push({ id: randomUUID().slice(0, 8), author: me, content: data.content || '', media: data.media, media_type: data.media_type, created_at: Date.now(), likes: [], comments: [] });
    return res.end(JSON.stringify({ ok: true }));
  }
  if (url.pathname === '/api/admin' && me?.is_owner) {
    return res.end(JSON.stringify({ users: [...users.values()], posts: posts.length }));
  }
  res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
}

const wss = new WebSocketServer({ server });
wss.on('connection', ws => {
  ws.on('message', raw => {
    try {
      const m = JSON.parse(raw);
      if (m.type === 'dm') {
        wss.clients.forEach(c => { if (c.readyState === 1) c.send(JSON.stringify({ type: 'dm', from: 'user', text: m.text })); });
      }
    } catch {}
  });
});

server.listen(PORT, () => console.log('NOKNO running on', PORT));
