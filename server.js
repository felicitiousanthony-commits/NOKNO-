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
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    username TEXT
  );
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user TEXT,
    type TEXT,
    from_user TEXT,
    text TEXT,
    created INTEGER,
    read INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS follows (
    follower TEXT,
    following TEXT,
    PRIMARY KEY (follower, following)
  );
`);

function hash(pw) {
  return createHash('sha256').update(pw).digest('hex');
}

function getUser(username) {
  return db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(username);
}

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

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
  const session = token ? db.prepare('SELECT username FROM sessions WHERE token = ?').get(token) : null;
  const user = session?.username;

  if (url.pathname === '/api/register' && req.method === 'POST') {
    const { username, password, name } = data;
    if (!username || !password) {
      res.writeHead(400);
      return res.end(JSON.stringify({ error: 'Username and password required' }));
    }
    if (getUser(username)) {
      res.writeHead(400);
      return res.end(JSON.stringify({ error: 'Username already taken' }));
    }
    const isFirst = db.prepare('SELECT COUNT(*) as c FROM users').get().c === 0;
    db.prepare('INSERT INTO users (username, name, password, is_admin, created) VALUES (?, ?, ?, ?, ?)')
      .run(username, name || username, hash(password), isFirst ? 1 : 0, Date.now());
    const t = randomUUID();
    db.prepare('INSERT INTO sessions (token, username) VALUES (?, ?)').run(t, username);
    res.end(JSON.stringify({ token: t, user: { username, name: name || username, is_admin: isFirst } }));
    return;
  }

  if (url.pathname === '/api/login' && req.method === 'POST') {
    const { username, password } = data;
    const u = getUser(username);
    if (!u || u.password !== hash(password)) {
      res.writeHead(401);
      return res.end(JSON.stringify({ error: 'Invalid username or password' }));
    }
    if (u.banned) {
      res.writeHead(403);
      return res.end(JSON.stringify({ error: 'Account banned' }));
    }
    const t = randomUUID();
    db.prepare('INSERT INTO sessions (token, username) VALUES (?, ?)').run(t, u.username);
    res.end(JSON.stringify({ token: t, user: { username: u.username, name: u.name, is_admin: !!u.is_admin } }));
    return;
  }

  if (url.pathname === '/api/reset-password' && req.method === 'POST') {
    const { username, newPassword } = data;
    const u = getUser(username);
    if (!u) {
      res.writeHead(404);
      return res.end(JSON.stringify({ error: 'User not found' }));
    }
    db.prepare('UPDATE users SET password = ? WHERE username = ?').run(hash(newPassword), u.username);
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/api/me' && req.method === 'GET') {
    if (!user) { res.writeHead(401); return res.end(JSON.stringify({ error: 'Unauthorized' })); }
    const u = getUser(user);
    res.end(JSON.stringify({ username: u.username, name: u.name, bio: u.bio, is_admin: !!u.is_admin }));
    return;
  }

  if (url.pathname === '/api/posts' && req.method === 'GET') {
    const now = Date.now();
    db.prepare('DELETE FROM stories WHERE created < ?').run(now - 24 * 60 * 60 * 1000);
    const posts = db.prepare('SELECT * FROM posts ORDER BY created DESC LIMIT 50').all().map(p => ({
      ...p,
      likes: JSON.parse(p.likes || '[]'),
      comments: JSON.parse(p.comments || '[]'),
      authorName: getUser(p.author)?.name || p.author
    }));
    res.end(JSON.stringify(posts));
    return;
  }

  if (url.pathname === '/api/posts' && req.method === 'POST') {
    if (!user) { res.writeHead(401); return res.end(JSON.stringify({ error: 'Unauthorized' })); }
    const id = randomUUID().slice(0, 8);
    db.prepare('INSERT INTO posts (id, author, text, image, video, created) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, user, data.text || '', data.image || null, data.video || null, Date.now());
    res.end(JSON.stringify({ id }));
    return;
  }

  if (url.pathname.startsWith('/api/posts/') && url.pathname.endsWith('/like') && req.method === 'POST') {
    if (!user) { res.writeHead(401); return res.end(JSON.stringify({ error: 'Unauthorized' })); }
    const id = url.pathname.split('/')[3];
    const post = db.prepare('SELECT * FROM posts WHERE id = ?').get(id);
    if (!post) { res.writeHead(404); return res.end(JSON.stringify({ error: 'Not found' })); }
    let likes = JSON.parse(post.likes || '[]');
    if (likes.includes(user)) likes = likes.filter(u => u !== user);
    else likes.push(user);
    db.prepare('UPDATE posts SET likes = ? WHERE id = ?').run(JSON.stringify(likes), id);
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/api/search' && req.method === 'GET') {
    const q = (url.searchParams.get('q') || '').toLowerCase();
    const users = db.prepare('SELECT username, name FROM users WHERE username LIKE ? OR name LIKE ? LIMIT 20')
      .all(`%${q}%`, `%${q}%`);
    const posts = db.prepare('SELECT * FROM posts WHERE text LIKE ? ORDER BY created DESC LIMIT 20')
      .all(`%${q}%`).map(p => ({ ...p, authorName: getUser(p.author)?.name || p.author }));
    res.end(JSON.stringify({ users, posts }));
    return;
  }

  if (url.pathname === '/api/admin/users' && req.method === 'GET') {
    const u = getUser(user);
    if (!u || !u.is_admin) { res.writeHead(403); return res.end(JSON.stringify({ error: 'Forbidden' })); }
    const users = db.prepare('SELECT username, name, created, is_admin, banned FROM users').all();
    res.end(JSON.stringify(users));
    return;
  }

  if (url.pathname === '/api/admin/stats' && req.method === 'GET') {
    const u = getUser(user);
    if (!u || !u.is_admin) { res.writeHead(403); return res.end(JSON.stringify({ error: 'Forbidden' })); }
    const stats = {
      users: db.prepare('SELECT COUNT(*) as c FROM users').get().c,
      posts: db.prepare('SELECT COUNT(*) as c FROM posts').get().c,
      stories: db.prepare('SELECT COUNT(*) as c FROM stories').get().c
    };
    res.end(JSON.stringify(stats));
    return;
  }

  if (url.pathname === '/api/admin/ban' && req.method === 'POST') {
    const u = getUser(user);
    if (!u || !u.is_admin) { res.writeHead(403); return res.end(JSON.stringify({ error: 'Forbidden' })); }
    db.prepare('UPDATE users SET banned = 1 WHERE username = ?').run(data.username);
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/api/admin/delete-post' && req.method === 'POST') {
    const u = getUser(user);
    if (!u || !u.is_admin) { res.writeHead(403); return res.end(JSON.stringify({ error: 'Forbidden' })); }
    db.prepare('DELETE FROM posts WHERE id = ?').run(data.id);
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: 'Not found' }));
}

const wss = new WebSocketServer({ server });
const clients = new Map();

wss.on('connection', (ws) => {
  clients.set(ws, { username: null, lastPing: Date.now() });

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    const client = clients.get(ws);
    if (!client) return;

    if (msg.type === 'ping') {
      client.lastPing = Date.now();
      ws.send(JSON.stringify({ type: 'pong' }));
      return;
    }

    if (msg.type === 'auth' && msg.token) {
      const s = db.prepare('SELECT username FROM sessions WHERE token = ?').get(msg.token);
      if (s) client.username = s.username;
      return;
    }

    if (msg.type === 'chat' && client.username && msg.text) {
      const data = JSON.stringify({
        type: 'chat',
        from: client.username,
        name: getUser(client.username)?.name || client.username,
        text: msg.text
      });
      for (const [cws] of clients) {
        if (cws.readyState === 1) cws.send(data);
      }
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
