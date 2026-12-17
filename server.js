import { WebSocketServer } from 'ws';
import { randomUUID, createHash } from 'crypto';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname } from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';

const root = fileURLToPath(new URL('.', import.meta.url));
const PORT = process.env.PORT || 8080;
const db = new Database(join(root, 'data.db'));

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, name TEXT, email TEXT,
  password TEXT, bio TEXT DEFAULT '', avatar TEXT, banner TEXT,
  location TEXT, website TEXT, verified INTEGER DEFAULT 0,
  is_owner INTEGER DEFAULT 0, role TEXT DEFAULT 'user', banned INTEGER DEFAULT 0,
  created_at INTEGER
);
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY, author_id TEXT, content TEXT, media_url TEXT, media_type TEXT,
  likes TEXT DEFAULT '[]', comments TEXT DEFAULT '[]', shares INTEGER DEFAULT 0,
  views INTEGER DEFAULT 0, visibility TEXT DEFAULT 'public', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS stories (
  id TEXT PRIMARY KEY, author_id TEXT, media_url TEXT, expires_at INTEGER
);
CREATE TABLE IF NOT EXISTS follows (
  follower_id TEXT, following_id TEXT, PRIMARY KEY (follower_id, following_id)
);
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, user_id TEXT, actor_id TEXT, type TEXT, message TEXT,
  read INTEGER DEFAULT 0, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY, from_id TEXT, to_id TEXT, content TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS groups (
  id TEXT PRIMARY KEY, name TEXT, description TEXT, owner_id TEXT,
  privacy TEXT DEFAULT 'public', members TEXT DEFAULT '[]', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, creator_id TEXT, title TEXT, description TEXT,
  start_time TEXT, location TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS listings (
  id TEXT PRIMARY KEY, seller_id TEXT, title TEXT, description TEXT,
  price TEXT, image_url TEXT, status TEXT DEFAULT 'active', created_at INTEGER
);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT);
CREATE TABLE IF NOT EXISTS bookmarks (user_id TEXT, post_id TEXT, PRIMARY KEY (user_id, post_id));
`);

const hash = pw => createHash('sha256').update(pw).digest('hex');
const getUser = id => db.prepare('SELECT * FROM users WHERE id = ?').get(id);
const getUserByName = name => db.prepare('SELECT * FROM users WHERE username = ? COLLATE NOCASE').get(name);

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith('/api/')) {
    res.setHeader('Content-Type', 'application/json');
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try { handleRequest(req, res, url, body ? JSON.parse(body) : {}); }
      catch { res.writeHead(400).end(JSON.stringify({ error: 'Invalid request' })); }
    });
    return;
  }
  const file = join(root, 'public', url.pathname === '/' ? 'index.html' : url.pathname);
  if (!existsSync(file)) { res.writeHead(404).end('Not found'); return; }
  const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
  res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'text/plain' });
  res.end(readFileSync(file));
});

function handleRequest(req, res, url, data) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  const session = token ? db.prepare('SELECT user_id FROM sessions WHERE token = ?').get(token) : null;
  const userId = session?.user_id;
  const me = userId ? getUser(userId) : null;

  if (url.pathname === '/api/auth/register' && req.method === 'POST') {
    const { username, password, name, email } = data;
    if (!username || !password) return res.writeHead(400).end(JSON.stringify({ error: 'Username and password required' }));
    if (getUserByName(username)) return res.writeHead(400).end(JSON.stringify({ error: 'Username taken' }));
    const id = randomUUID();
    const isOwner = username.toLowerCase() === 'felicitious';
    db.prepare(`INSERT INTO users (id, username, name, email, password, is_owner, verified, role, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, username, name || username, email || '', hash(password), isOwner ? 1 : 0, isOwner ? 1 : 0, isOwner ? 'owner' : 'user', Date.now());
    const sessionToken = randomUUID();
    db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(sessionToken, id);
    return res.end(JSON.stringify({ token: sessionToken, user: { id, username, name: name || username, is_owner: isOwner } }));
  }

  if (url.pathname === '/api/auth/login' && req.method === 'POST') {
    const user = getUserByName(data.username);
    if (!user || user.password !== hash(data.password)) return res.writeHead(401).end(JSON.stringify({ error: 'Invalid credentials' }));
    if (user.banned) return res.writeHead(403).end(JSON.stringify({ error: 'Account suspended' }));
    const sessionToken = randomUUID();
    db.prepare('INSERT INTO sessions (token, user_id) VALUES (?, ?)').run(sessionToken, user.id);
    return res.end(JSON.stringify({ token: sessionToken, user }));
  }

  if (url.pathname === '/api/me') {
    if (!me) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    return res.end(JSON.stringify(me));
  }

  if (url.pathname === '/api/feed') {
    const posts = db.prepare('SELECT * FROM posts ORDER BY created_at DESC LIMIT 40').all().map(p => ({
      ...p,
      likes: JSON.parse(p.likes || '[]'),
      comments: JSON.parse(p.comments || '[]'),
      author: getUser(p.author_id)
    }));
    return res.end(JSON.stringify(posts));
  }

  if (url.pathname === '/api/posts' && req.method === 'POST') {
    if (!userId) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const id = randomUUID().slice(0, 10);
    db.prepare('INSERT INTO posts (id, author_id, content, media_url, media_type, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, userId, data.content || '', data.media_url || null, data.media_type || null, Date.now());
    return res.end(JSON.stringify({ id }));
  }

  if (url.pathname === '/api/posts/like' && req.method === 'POST') {
    if (!userId) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const post = db.prepare('SELECT likes FROM posts WHERE id = ?').get(data.id);
    if (!post) return res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
    let likes = JSON.parse(post.likes || '[]');
    likes = likes.includes(userId) ? likes.filter(id => id !== userId) : [...likes, userId];
    db.prepare('UPDATE posts SET likes = ? WHERE id = ?').run(JSON.stringify(likes), data.id);
    return res.end(JSON.stringify({ likes: likes.length }));
  }

  if (url.pathname === '/api/posts/comment' && req.method === 'POST') {
    if (!userId) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const post = db.prepare('SELECT comments, author_id FROM posts WHERE id = ?').get(data.id);
    if (!post) return res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
    const comments = JSON.parse(post.comments || '[]');
    comments.push({ id: randomUUID().slice(0, 6), author_id: userId, content: data.content, created_at: Date.now() });
    db.prepare('UPDATE posts SET comments = ? WHERE id = ?').run(JSON.stringify(comments), data.id);
    if (post.author_id !== userId) {
      db.prepare('INSERT INTO notifications (id, user_id, actor_id, type, message, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(randomUUID().slice(0, 8), post.author_id, userId, 'comment', 'commented on your post', Date.now());
    }
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/follow' && req.method === 'POST') {
    if (!userId) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const target = getUserByName(data.username);
    if (!target) return res.writeHead(404).end(JSON.stringify({ error: 'User not found' }));
    const exists = db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?').get(userId, target.id);
    if (exists) {
      db.prepare('DELETE FROM follows WHERE follower_id = ? AND following_id = ?').run(userId, target.id);
    } else {
      db.prepare('INSERT INTO follows (follower_id, following_id) VALUES (?, ?)').run(userId, target.id);
      db.prepare('INSERT INTO notifications (id, user_id, actor_id, type, message, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(randomUUID().slice(0, 8), target.id, userId, 'follow', 'started following you', Date.now());
    }
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/profile') {
    const profileUser = getUserByName(url.searchParams.get('username'));
    if (!profileUser) return res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
    const posts = db.prepare('SELECT * FROM posts WHERE author_id = ? ORDER BY created_at DESC').all(profileUser.id);
    const followers = db.prepare('SELECT COUNT(*) as c FROM follows WHERE following_id = ?').get(profileUser.id).c;
    const following = db.prepare('SELECT COUNT(*) as c FROM follows WHERE follower_id = ?').get(profileUser.id).c;
    const isFollowing = userId ? !!db.prepare('SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?').get(userId, profileUser.id) : false;
    return res.end(JSON.stringify({ user: profileUser, posts, followers, following, isFollowing }));
  }

  if (url.pathname === '/api/search') {
    const q = '%' + (url.searchParams.get('q') || '') + '%';
    const users = db.prepare('SELECT id, username, name, avatar, verified FROM users WHERE username LIKE ? OR name LIKE ? LIMIT 20').all(q, q);
    const posts = db.prepare('SELECT id, content, author_id FROM posts WHERE content LIKE ? LIMIT 20').all(q);
    return res.end(JSON.stringify({ users, posts }));
  }

  if (url.pathname === '/api/notifications') {
    if (!userId) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const notes = db.prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30').all(userId);
    return res.end(JSON.stringify(notes.map(n => ({ ...n, actor: getUser(n.actor_id) }))));
  }

  if (url.pathname === '/api/stories' && req.method === 'GET') {
    const stories = db.prepare('SELECT * FROM stories WHERE expires_at > ?').all(Date.now());
    return res.end(JSON.stringify(stories.map(s => ({ ...s, author: getUser(s.author_id) }))));
  }

  if (url.pathname === '/api/stories' && req.method === 'POST') {
    if (!userId) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    db.prepare('INSERT INTO stories (id, author_id, media_url, expires_at) VALUES (?, ?, ?, ?)')
      .run(randomUUID().slice(0, 8), userId, data.media_url, Date.now() + 86400000);
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/events' && req.method === 'GET') {
    return res.end(JSON.stringify(db.prepare('SELECT * FROM events ORDER BY created_at DESC').all()));
  }
  if (url.pathname === '/api/events' && req.method === 'POST') {
    if (!userId) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    db.prepare('INSERT INTO events (id, creator_id, title, description, start_time, location, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID().slice(0, 8), userId, data.title, data.description || '', data.start_time || '', data.location || '', Date.now());
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/listings' && req.method === 'GET') {
    return res.end(JSON.stringify(db.prepare('SELECT * FROM listings WHERE status = ? ORDER BY created_at DESC').all('active')));
  }
  if (url.pathname === '/api/listings' && req.method === 'POST') {
    if (!userId) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    db.prepare('INSERT INTO listings (id, seller_id, title, description, price, image_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(randomUUID().slice(0, 8), userId, data.title, data.description || '', data.price || '', data.image_url || null, Date.now());
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/groups' && req.method === 'GET') {
    return res.end(JSON.stringify(db.prepare('SELECT * FROM groups').all()));
  }
  if (url.pathname === '/api/groups' && req.method === 'POST') {
    if (!userId) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    db.prepare('INSERT INTO groups (id, name, description, owner_id, members, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(randomUUID().slice(0, 8), data.name, data.description || '', userId, JSON.stringify([userId]), Date.now());
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/admin/users' && req.method === 'GET') {
    if (!me || !me.is_owner) return res.writeHead(403).end(JSON.stringify({ error: 'Owner only' }));
    const users = db.prepare('SELECT id, username, name, banned, role FROM users').all();
    return res.end(JSON.stringify(users));
  }

  if (url.pathname === '/api/admin/ban' && req.method === 'POST') {
    if (!me || !me.is_owner) return res.writeHead(403).end(JSON.stringify({ error: 'Owner only' }));
    db.prepare('UPDATE users SET banned = 1 WHERE username = ?').run(data.username);
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/admin/unban' && req.method === 'POST') {
    if (!me || !me.is_owner) return res.writeHead(403).end(JSON.stringify({ error: 'Owner only' }));
    db.prepare('UPDATE users SET banned = 0 WHERE username = ?').run(data.username);
    return res.end(JSON.stringify({ ok: true }));
  }

  if (url.pathname === '/api/bookmarks' && req.method === 'POST') {
    if (!userId) return res.writeHead(401).end(JSON.stringify({ error: 'Unauthorized' }));
    const exists = db.prepare('SELECT 1 FROM bookmarks WHERE user_id = ? AND post_id = ?').get(userId, data.id);
    if (exists) db.prepare('DELETE FROM bookmarks WHERE user_id = ? AND post_id = ?').run(userId, data.id);
    else db.prepare('INSERT INTO bookmarks (user_id, post_id) VALUES (?, ?)').run(userId, data.id);
    return res.end(JSON.stringify({ ok: true }));
  }

  res.writeHead(404).end(JSON.stringify({ error: 'Not found' }));
}

const wss = new WebSocketServer({ server });
const clients = new Map();

wss.on('connection', ws => {
  clients.set(ws, null);
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type === 'auth') {
      const sess = db.prepare('SELECT user_id FROM sessions WHERE token = ?').get(msg.token);
      if (sess) clients.set(ws, sess.user_id);
    }
    if (msg.type === 'message' && clients.get(ws) && msg.to && msg.content) {
      const fromId = clients.get(ws);
      const toUser = getUserByName(msg.to);
      if (!toUser) return;
      db.prepare('INSERT INTO messages (id, from_id, to_id, content, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(randomUUID().slice(0, 8), fromId, toUser.id, msg.content, Date.now());
      const payload = JSON.stringify({ type: 'message', from: getUser(fromId)?.username, content: msg.content });
      for (const [sock, id] of clients) {
        if (sock.readyState === 1 && (id === toUser.id || id === fromId)) sock.send(payload);
      }
    }
  });
  ws.on('close', () => clients.delete(ws));
});

server.listen(PORT, () => console.log(`NOKNO full platform listening on ${PORT}`));
