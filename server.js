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
    id TEXT PRIMARY KEY, author TEXT, text TEXT, image TEXT, video TEXT, audio TEXT,
    likes TEXT DEFAULT '[]', reactions TEXT DEFAULT '{}', comments TEXT DEFAULT '[]',
    hashtags TEXT DEFAULT '[]', location TEXT, poll TEXT, poll_votes TEXT DEFAULT '{}',
    repost_of TEXT, scheduled INTEGER, draft INTEGER DEFAULT 0, created INTEGER
  );
  CREATE TABLE IF NOT EXISTS stories (
    id TEXT PRIMARY KEY, author TEXT, text TEXT, image TEXT, close_friends INTEGER DEFAULT 0, created INTEGER
  );
  CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, username TEXT);
  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY, user TEXT, type TEXT, from_user TEXT, text TEXT, created INTEGER, read INTEGER DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS follows (follower TEXT, following TEXT, PRIMARY KEY (follower, following));
  CREATE TABLE IF NOT EXISTS close_friends (user TEXT, friend TEXT, PRIMARY KEY (user, friend));
  CREATE TABLE IF NOT EXISTS dms (
    id TEXT PRIMARY KEY, from_user TEXT, to_user TEXT, text TEXT, audio TEXT, created INTEGER
  );
  CREATE TABLE IF NOT EXISTS groups (
    id TEXT PRIMARY KEY, name TEXT, members TEXT, created INTEGER
  );
  CREATE TABLE IF NOT EXISTS group_messages (
    id TEXT PRIMARY KEY, group_id TEXT, from_user TEXT, text TEXT, created INTEGER
  );
  CREATE TABLE IF NOT EXISTS activity (
    id TEXT PRIMARY KEY, user TEXT, action TEXT, detail TEXT, created INTEGER
  );
  CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY, user TEXT, text TEXT, created INTEGER
  );
`);

function hash(pw) { return createHash('sha256').update(pw).digest('hex'); }
function getUser(u) { return db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(u); }
function logActivity(user, action, detail = '') {
  db.prepare('INSERT INTO activity (id, user, action, detail, created) VALUES (?, ?, ?, ?, ?)').run(randomUUID().slice(0,8), user, action, detail, Date.now());
}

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
    if (!username || !password) return res.writeHead(400).end(JSON.stringify({ error: 'Required' }));
    if (getUser(username)) return res.writeHead(400).end(JSON.stringify({ error: 'Taken' }));
    const isFirst = db.prepare('SELECT COUNT(*) as c FROM users').get().c === 0;
    db.prepare('INSERT INTO users (username, name, password, is_admin, created) VALUES (?, ?, ?, ?, ?)')
      .run(username, name || username, hash(password), isFirst ? 1 : 0, Date.now());
    const t = randomUUID();
    db.prepare('INSERT INTO sessions (token, username) VALUES (?, ?)').run(t, username);
    logActivity(username, 'register');
    return res.end(JSON.stringify({ token: t, user: { username, name: name || username, is_admin: isFirst } }));
  }

  if (url.pathname === '/api/login' && req.method === 'POST') {
    const u = getUser(data.username);
    if (!u || u.password !== hash(data.password)) return res.writeHead(401).end(JSON.stringify({ error: 'Invalid' }));
    const t = randomUUID();
    db.prepare('INSERT INTO sessions (token, username) VALUES (?, ?)').run(t, u.username);
    logActivity(u.username, 'login');
    return res.end(JSON.stringify({ token: t, user: { username: u.username, name: u.name, is_admin: !!u.is_admin } }));
  }

  if (url.pathname === '/api/me' && req.method === 'GET') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    return res.end(JSON.stringify(getUser(user)));
  }

  if (url.pathname === '/api/posts' && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const id = randomUUID().slice(0, 8);
    db.prepare(`INSERT INTO posts (id, author, text, image, video, audio, location, poll, draft, created)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      id, user, data.text || '', data.image || null, data.video || null, data.audio || null,
      data.location || null, data.poll ? JSON.stringify(data.poll) : null, data.draft ? 1 : 0, Date.now()
    );
    if (!data.draft) { logActivity(user, 'post', id); broadcast({ type: 'new-post' }); }
    return res.end(JSON.stringify({ id }));
  }

  if (url.pathname === '/api/posts' && req.method === 'GET') {
    const posts = db.prepare('SELECT * FROM posts WHERE draft = 0 ORDER BY created DESC LIMIT 40').all()
      .map(p => ({ ...p, poll: p.poll ? JSON.parse(p.poll) : null, poll_votes: JSON.parse(p.poll_votes || '{}'),
        authorName: getUser(p.author)?.name || p.author }));
    return res.end(JSON.stringify(posts));
  }

  if (url.pathname === '/api/vote' && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const post = db.prepare('SELECT poll_votes FROM posts WHERE id = ?').get(data.id);
    if (!post) return res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
    const votes = JSON.parse(post.poll_votes || '{}');
    votes[user] = data.option;
    db.prepare('UPDATE posts SET poll_votes = ? WHERE id = ?').run(JSON.stringify(votes), data.id);
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/drafts' && req.method === 'GET') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    return res.end(JSON.stringify(db.prepare('SELECT * FROM posts WHERE author = ? AND draft = 1').all(user)));
  }

  if (url.pathname === '/api/activity' && req.method === 'GET') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    return res.end(JSON.stringify(db.prepare('SELECT * FROM activity WHERE user = ? ORDER BY created DESC LIMIT 30').all(user)));
  }

  if (url.pathname === '/api/close-friends' && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    db.prepare('INSERT OR IGNORE INTO close_friends (user, friend) VALUES (?, ?)').run(user, data.username);
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/admin/analytics' && req.method === 'GET') {
    const u = getUser(user);
    if (!u?.is_admin) return res.writeHead(403).end(JSON.stringify({ error: 'Forbidden' }));
    return res.end(JSON.stringify({
      users: db.prepare('SELECT COUNT(*) as c FROM users').get().c,
      posts: db.prepare('SELECT COUNT(*) as c FROM posts WHERE draft = 0').get().c,
      groups: db.prepare('SELECT COUNT(*) as c FROM groups').get().c
    }));
  }

  if (url.pathname === '/api/groups' && req.method === 'GET') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const groups = db.prepare('SELECT * FROM groups').all().filter(g => JSON.parse(g.members || '[]').includes(user));
    return res.end(JSON.stringify(groups.map(g => ({ ...g, members: JSON.parse(g.members) }))));
  }

  if (url.pathname === '/api/groups' && req.method === 'POST') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const id = randomUUID().slice(0, 8);
    const members = [user, ...(data.members || [])];
    db.prepare('INSERT INTO groups (id, name, members, created) VALUES (?, ?, ?, ?)').run(id, data.name || 'Group', JSON.stringify(members), Date.now());
    return res.end(JSON.stringify({ id }));
  }

  if (url.pathname === '/api/group-messages' && req.method === 'GET') {
    if (!user) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    return res.end(JSON.stringify(db.prepare('SELECT * FROM group_messages WHERE group_id = ? ORDER BY created').all(url.searchParams.get('id'))));
  }

  res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
}

const wss = new WebSocketServer({ server });
const clients = new Map();

function broadcast(msg) {
  const data = JSON.stringify(msg);
  for (const [ws] of clients) if (ws.readyState === 1) ws.send(data);
}

wss.on('connection', ws => {
  clients.set(ws, { username: null });
  ws.on('message', raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    const client = clients.get(ws);
    if (msg.type === 'auth' && msg.token) {
      const s = db.prepare('SELECT username FROM sessions WHERE token = ?').get(msg.token);
      if (s) client.username = s.username;
    }
    if (msg.type === 'group-message' && client.username && msg.group && msg.text) {
      db.prepare('INSERT INTO group_messages (id, group_id, from_user, text, created) VALUES (?, ?, ?, ?, ?)')
        .run(randomUUID().slice(0,8), msg.group, client.username, msg.text, Date.now());
      broadcast({ type: 'group-message', group: msg.group, from: client.username, text: msg.text });
    }
  });
  ws.on('close', () => clients.delete(ws));
});

server.listen(PORT, () => console.log('NOKNO v14 ready'));
