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
    name TEXT, password TEXT, bio TEXT DEFAULT '', avatar TEXT,
    is_admin INTEGER DEFAULT 0, banned INTEGER DEFAULT 0, created INTEGER
  );
  CREATE TABLE IF NOT EXISTS posts (
    id TEXT PRIMARY KEY, author TEXT, text TEXT, image TEXT, video TEXT,
    likes TEXT DEFAULT '[]', comments TEXT DEFAULT '[]', created INTEGER
  );
  CREATE TABLE IF NOT EXISTS stories (
    id TEXT PRIMARY KEY, author TEXT, text TEXT, image TEXT, created INTEGER
  );
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, username TEXT);
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY, user TEXT, type TEXT, from_user TEXT, text TEXT, created INTEGER, read INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS follows (follower TEXT, following TEXT, PRIMARY KEY (follower, following));
  CREATE TABLE IF NOT EXISTS dms (
    id TEXT PRIMARY KEY, from_user TEXT, to_user TEXT, text TEXT, created INTEGER, read INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS blocks (blocker TEXT, blocked TEXT, PRIMARY KEY (blocker, blocked));
  CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, reporter TEXT, target TEXT, reason TEXT, created INTEGER);
`);

function hash(pw) { return createHash('sha256').update(pw).digest('hex'); }
function getUser(u) { return db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(u); }

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith('/api/')) {
    res.setHeader('Content-Type', 'application/json');
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      try { handleApi(req, res, url, body ? JSON.parse(body) : {}); }
      catch (e) { res.writeHead(400); res.end(JSON.stringify({ error: 'Bad request' })); }
    });
    return;
  }
  const path = join(__dirname, 'public', url.pathname === '/' ? 'index.html' : url.pathname);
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
    if (!username || !password || password.length < 4) return res.writeHead(400).end(JSON.stringify({ error: 'Username and password (4+ chars) required' }));
    if (getUser(username)) return res.writeHead(400).end(JSON.stringify({ error: 'Username taken' }));
    const isFirst = db.prepare('SELECT COUNT(*) as c FROM users').get().c === 0;
    db.prepare('INSERT INTO users (username, name, password, is_admin, created) VALUES (?, ?, ?, ?, ?)')
      .run(username, name || username, hash(password), isFirst ? 1 : 0, Date.now());
    const t = randomUUID();
    db.prepare('INSERT INTO sessions (token, username) VALUES (?, ?)').run(t, username);
    return res.end(JSON.stringify({ token: t, user: { username, name: name || username, is_admin: isFirst } }));
  }

  if (url.pathname === '/api/login' && req.method === 'POST') {
    const u = getUser(data.username);
    if (!u || u.password !== hash(data.password)) return res.writeHead(401).end(JSON.stringify({ error: 'Invalid credentials' }));
    if (u.banned) return res.writeHead(403).end(JSON.stringify({ error: 'Banned' }));
    const t = randomUUID();
    db.prepare('INSERT INTO sessions (token, username) VALUES (?, ?)').run(t, u.username);
    return res.end(JSON.stringify({ token: t, user: { username: u.username, name: u.name, is_admin: !!u.is_admin, avatar: u.avatar } }));
  }

  if (url.pathname === '/api/me' && req.method === 'GET') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const u = getUser(user);
    return res.end(JSON.stringify({ username: u.username, name: u.name, bio: u.bio, avatar: u.avatar, is_admin: !!u.is_admin }));
  }

  if (url.pathname === '/api/posts' && req.method === 'GET') {
    const posts = db.prepare('SELECT * FROM posts ORDER BY created DESC LIMIT 40').all().map(p => ({
      ...p, likes: JSON.parse(p.likes || '[]'), comments: JSON.parse(p.comments || '[]'),
      authorName: getUser(p.author)?.name || p.author, authorAvatar: getUser(p.author)?.avatar
    }));
    return res.end(JSON.stringify(posts));
  }

  if (url.pathname === '/api/posts' && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const id = randomUUID().slice(0, 8);
    db.prepare('INSERT INTO posts (id, author, text, image, video, created) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, user, data.text || '', data.image || null, data.video || null, Date.now());
    broadcast({ type: 'new-post', id });
    return res.end(JSON.stringify({ id }));
  }

  if (url.pathname.startsWith('/api/posts/') && url.pathname.endsWith('/comment') && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const id = url.pathname.split('/')[3];
    const post = db.prepare('SELECT comments FROM posts WHERE id = ?').get(id);
    if (!post) return res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
    const comments = JSON.parse(post.comments || '[]');
    comments.push({ author: user, text: data.text, created: Date.now() });
    db.prepare('UPDATE posts SET comments = ? WHERE id = ?').run(JSON.stringify(comments), id);
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname.startsWith('/api/posts/') && url.pathname.endsWith('/like') && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const id = url.pathname.split('/')[3];
    const post = db.prepare('SELECT likes FROM posts WHERE id = ?').get(id);
    if (!post) return res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
    let likes = JSON.parse(post.likes || '[]');
    likes = likes.includes(user) ? likes.filter(u => u !== user) : [...likes, user];
    db.prepare('UPDATE posts SET likes = ? WHERE id = ?').run(JSON.stringify(likes), id);
    broadcast({ type: 'like-update', id, count: likes.length });
    return res.end(JSON.stringify({ count: likes.length }));
  }

  if (url.pathname === '/api/posts/delete' && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    db.prepare('DELETE FROM posts WHERE id = ? AND author = ?').run(data.id, user);
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/stories' && req.method === 'GET') {
    const stories = db.prepare('SELECT * FROM stories WHERE created > ? ORDER BY created DESC').all(Date.now() - 86400000);
    return res.end(JSON.stringify(stories.map(s => ({ ...s, authorName: getUser(s.author)?.name || s.author }))));
  }

  if (url.pathname === '/api/stories' && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const id = randomUUID().slice(0, 8);
    db.prepare('INSERT INTO stories (id, author, text, image, created) VALUES (?, ?, ?, ?, ?)').run(id, user, data.text || '', data.image || null, Date.now());
    return res.end(JSON.stringify({ id }));
  }

  if (url.pathname === '/api/dms' && req.method === 'GET') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const other = url.searchParams.get('with');
    const msgs = db.prepare(`SELECT * FROM dms WHERE (from_user=? AND to_user=?) OR (from_user=? AND to_user=?) ORDER BY created`).all(user, other, other, user);
    return res.end(JSON.stringify(msgs));
  }

  if (url.pathname === '/api/conversations' && req.method === 'GET') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const convos = db.prepare(`
      SELECT DISTINCT CASE WHEN from_user = ? THEN to_user ELSE from_user END as other
      FROM dms WHERE from_user = ? OR to_user = ?
    `).all(user, user, user);
    return res.end(JSON.stringify(convos));
  }

  if (url.pathname === '/api/notifications' && req.method === 'GET') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const notes = db.prepare('SELECT * FROM notifications WHERE user = ? ORDER BY created DESC LIMIT 20').all(user);
    return res.end(JSON.stringify(notes));
  }

  if (url.pathname === '/api/block' && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    db.prepare('INSERT OR IGNORE INTO blocks (blocker, blocked) VALUES (?, ?)').run(user, data.username);
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/report' && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    db.prepare('INSERT INTO reports (id, reporter, target, reason, created) VALUES (?, ?, ?, ?, ?)').run(randomUUID().slice(0,8), user, data.target, data.reason || '', Date.now());
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/export' && req.method === 'GET') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const data = {
      user: getUser(user),
      posts: db.prepare('SELECT * FROM posts WHERE author = ?').all(user),
      dms: db.prepare('SELECT * FROM dms WHERE from_user = ? OR to_user = ?').all(user, user)
    };
    return res.end(JSON.stringify(data));
  }

  if (url.pathname === '/api/admin/users' && req.method === 'GET') {
    if (!getUser(user)?.is_admin) return res.writeHead(403).end(JSON.stringify({ error: 'Forbidden' }));
    return res.end(JSON.stringify(db.prepare('SELECT username, name, banned FROM users').all()));
  }

  res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
}

const wss = new WebSocketServer({ server });
const clients = new Map();

function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const [ws] of clients) if (ws.readyState === 1) ws.send(data);
}

wss.on('connection', (ws) => {
  clients.set(ws, { username: null });
  ws.on('message', raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    const client = clients.get(ws);
    if (msg.type === 'auth' && msg.token) {
      const s = db.prepare('SELECT username FROM sessions WHERE token = ?').get(msg.token);
      if (s) client.username = s.username;
    }
    if (msg.type === 'dm' && client.username && msg.to && msg.text) {
      const id = randomUUID().slice(0, 8);
      db.prepare('INSERT INTO dms (id, from_user, to_user, text, created) VALUES (?, ?, ?, ?, ?)').run(id, client.username, msg.to, msg.text, Date.now());
      const data = JSON.stringify({ type: 'dm', from: client.username, to: msg.to, text: msg.text, time: Date.now() });
      for (const [cws, c] of clients) {
        if (cws.readyState === 1 && (c.username === msg.to || c.username === client.username)) cws.send(data);
      }
    }
  });
  ws.on('close', () => clients.delete(ws));
});

server.listen(PORT, () => console.log('NOKNO ready on', PORT));
