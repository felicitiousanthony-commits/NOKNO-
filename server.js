import { WebSocketServer } from 'ws';
import { randomUUID, createHash } from 'crypto';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname } from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PORT = process.env.PORT || 8080;
const db = new Database(join(__dirname, 'nokno.db'));

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    username TEXT PRIMARY KEY COLLATE NOCASE,
    name TEXT,
    password TEXT,
    bio TEXT DEFAULT '',
    is_admin INTEGER DEFAULT 0,
    banned INTEGER DEFAULT 0,
    created INTEGER
  );
  CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY,
    author TEXT,
    text TEXT,
    image TEXT,
    video TEXT,
    likes TEXT DEFAULT '[]',
    comments TEXT DEFAULT '[]',
    created INTEGER
  );
  CREATE TABLE IF NOT EXISTS stories (
    id TEXT PRIMARY KEY,
    author TEXT,
    text TEXT,
    image TEXT,
    created INTEGER
  );
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, username TEXT);
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY, user TEXT, type TEXT, from_user TEXT, text TEXT, created INTEGER, read INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS follows (
    follower TEXT, following TEXT, PRIMARY KEY (follower, following)
  );
  CREATE TABLE IF NOT EXISTS dms (
    id TEXT PRIMARY KEY, from_user TEXT, to_user TEXT, text TEXT, created INTEGER
  );
`);

function hash(pw) { return createHash('sha256').update(pw).digest('hex'); }
function getUser(username) { return db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(username); }

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith('/api/')) {
    res.setHeader('Content-Type', 'application/json');
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      try { handleApi(req, res, url, body ? JSON.parse(body) : {}); }
      catch { res.writeHead(400); res.end(JSON.stringify({ error: 'Bad request' })); }
    });
    return;
  }
  let path = join(__dirname, 'public', url.pathname === '/' ? 'index.html' : url.pathname);
  if (!existsSync(path)) { res.writeHead(404); res.end('Not found'); return; }
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  res.writeHead(200, { 'Content-Type': types[extname(path)] || 'text/plain' });
  res.end(readFileSync(path));
});

function handleApi(req, res, url, data) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  const session = token ? db.prepare('SELECT username FROM sessions WHERE token = ?').get(token) : null;
  const user = session?.username;

  if (url.pathname === '/api/register' && req.method === 'POST') {
    const { username, password, name } = data;
    if (!username || !password) return res.writeHead(400).end(JSON.stringify({ error: 'Username and password required' }));
    if (getUser(username)) return res.writeHead(400).end(JSON.stringify({ error: 'Username already taken' }));
    const isFirst = db.prepare('SELECT COUNT(*) as c FROM users').get().c === 0;
    db.prepare('INSERT INTO users (username, name, password, is_admin, created) VALUES (?, ?, ?, ?, ?)')
      .run(username, name || username, hash(password), isFirst ? 1 : 0, Date.now());
    const t = randomUUID();
    db.prepare('INSERT INTO sessions (token, username) VALUES (?, ?)').run(t, username);
    return res.end(JSON.stringify({ token: t, user: { username, name: name || username, is_admin: isFirst } }));
  }

  if (url.pathname === '/api/login' && req.method === 'POST') {
    const u = getUser(data.username);
    if (!u || u.password !== hash(data.password)) return res.writeHead(401).end(JSON.stringify({ error: 'Invalid username or password' }));
    if (u.banned) return res.writeHead(403).end(JSON.stringify({ error: 'Account banned' }));
    const t = randomUUID();
    db.prepare('INSERT INTO sessions (token, username) VALUES (?, ?)').run(t, u.username);
    return res.end(JSON.stringify({ token: t, user: { username: u.username, name: u.name, is_admin: !!u.is_admin } }));
  }

  if (url.pathname === '/api/reset-password' && req.method === 'POST') {
    const u = getUser(data.username);
    if (!u) return res.writeHead(404).end(JSON.stringify({ error: 'User not found' }));
    db.prepare('UPDATE users SET password = ? WHERE username = ?').run(hash(data.newPassword), u.username);
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/me' && req.method === 'GET') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const u = getUser(user);
    return res.end(JSON.stringify({ username: u.username, name: u.name, bio: u.bio, is_admin: !!u.is_admin }));
  }

  if (url.pathname === '/api/posts' && req.method === 'GET') {
    db.prepare('DELETE FROM stories WHERE created < ?').run(Date.now() - 86400000);
    const posts = db.prepare('SELECT * FROM posts ORDER BY created DESC LIMIT 50').all().map(p => ({
      ...p, likes: JSON.parse(p.likes || '[]'), comments: JSON.parse(p.comments || '[]'),
      authorName: getUser(p.author)?.name || p.author
    }));
    return res.end(JSON.stringify(posts));
  }

  if (url.pathname === '/api/posts' && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const id = randomUUID().slice(0, 8);
    db.prepare('INSERT INTO posts (id, author, text, image, video, created) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, user, data.text || '', data.image || null, data.video || null, Date.now());
    return res.end(JSON.stringify({ id }));
  }

  if (url.pathname === '/api/stories' && req.method === 'GET') {
    const stories = db.prepare('SELECT * FROM stories WHERE created > ? ORDER BY created DESC').all(Date.now() - 86400000)
      .map(s => ({ ...s, authorName: getUser(s.author)?.name || s.author }));
    return res.end(JSON.stringify(stories));
  }

  if (url.pathname === '/api/stories' && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const id = randomUUID().slice(0, 8);
    db.prepare('INSERT INTO stories (id, author, text, image, created) VALUES (?, ?, ?, ?, ?)')
      .run(id, user, data.text || '', data.image || null, Date.now());
    return res.end(JSON.stringify({ id }));
  }

  if (url.pathname === '/api/dms' && req.method === 'GET') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const other = url.searchParams.get('with');
    const msgs = db.prepare('SELECT * FROM dms WHERE (from_user = ? AND to_user = ?) OR (from_user = ? AND to_user = ?) ORDER BY created').all(user, other, other, user);
    return res.end(JSON.stringify(msgs));
  }

  if (url.pathname === '/api/profile' && req.method === 'GET') {
    const username = url.searchParams.get('u');
    const u = getUser(username);
    if (!u) return res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
    const posts = db.prepare('SELECT * FROM posts WHERE author = ? ORDER BY created DESC LIMIT 20').all(u.username);
    return res.end(JSON.stringify({ user: { username: u.username, name: u.name, bio: u.bio }, posts }));
  }

  if (url.pathname === '/api/follow' && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const target = data.username;
    const exists = db.prepare('SELECT 1 FROM follows WHERE follower = ? AND following = ?').get(user, target);
    if (exists) db.prepare('DELETE FROM follows WHERE follower = ? AND following = ?').run(user, target);
    else db.prepare('INSERT INTO follows (follower, following) VALUES (?, ?)').run(user, target);
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/admin/stats' && req.method === 'GET') {
    const u = getUser(user);
    if (!u?.is_admin) return res.writeHead(403).end(JSON.stringify({ error: 'Forbidden' }));
    return res.end(JSON.stringify({
      users: db.prepare('SELECT COUNT(*) as c FROM users').get().c,
      posts: db.prepare('SELECT COUNT(*) as c FROM posts').get().c
    }));
  }

  if (url.pathname === '/api/admin/users' && req.method === 'GET') {
    const u = getUser(user);
    if (!u?.is_admin) return res.writeHead(403).end(JSON.stringify({ error: 'Forbidden' }));
    return res.end(JSON.stringify(db.prepare('SELECT username, name, banned FROM users').all()));
  }

  if (url.pathname === '/api/admin/ban' && req.method === 'POST') {
    const u = getUser(user);
    if (!u?.is_admin) return res.writeHead(403).end(JSON.stringify({ error: 'Forbidden' }));
    db.prepare('UPDATE users SET banned = 1 WHERE username = ?').run(data.username);
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/admin/delete-post' && req.method === 'POST') {
    const u = getUser(user);
    if (!u?.is_admin) return res.writeHead(403).end(JSON.stringify({ error: 'Forbidden' }));
    db.prepare('DELETE FROM posts WHERE id = ?').run(data.id);
    return res.end(JSON.stringify({ ok: true }));
  }

  res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
}

const wss = new WebSocketServer({ server });
const clients = new Map();

wss.on('connection', (ws) => {
  clients.set(ws, { username: null });
  ws.on('message', (raw) => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    const client = clients.get(ws);
    if (msg.type === 'auth' && msg.token) {
      const s = db.prepare('SELECT username FROM sessions WHERE token = ?').get(msg.token);
      if (s) client.username = s.username;
    }
    if (msg.type === 'dm' && client.username && msg.to && msg.text) {
      const id = randomUUID().slice(0, 8);
      db.prepare('INSERT INTO dms (id, from_user, to_user, text, created) VALUES (?, ?, ?, ?, ?)').run(id, client.username, msg.to, msg.text, Date.now());
      const data = JSON.stringify({ type: 'dm', from: client.username, to: msg.to, text: msg.text });
      for (const [cws, c] of clients) {
        if (cws.readyState === 1 && (c.username === msg.to || c.username === client.username)) cws.send(data);
      }
    }
  });
  ws.on('close', () => clients.delete(ws));
});

server.listen(PORT, () => console.log(`NOKNO on ${PORT}`));
