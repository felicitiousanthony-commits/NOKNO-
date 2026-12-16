import { WebSocketServer } from 'ws';
import { randomUUID, createHash } from 'crypto';
import { createServer } from 'http';
import { readFileSync, existsSync, writeFileSync } from 'fs';
import { join, extname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PORT = process.env.PORT || 8080;
const DATA_FILE = join(__dirname, 'data.json');

let db = { users: {}, posts: [], stories: [], dms: [], notifications: [], sessions: {} };
if (existsSync(DATA_FILE)) {
  try { db = JSON.parse(readFileSync(DATA_FILE, 'utf8')); } catch {}
}
if (!db.stories) db.stories = [];
if (!db.dms) db.dms = [];
if (!db.notifications) db.notifications = [];

function save() {
  writeFileSync(DATA_FILE, JSON.stringify(db, null, 2));
}

function hash(pw) {
  return createHash('sha256').update(pw).digest('hex');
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
  const user = token ? db.sessions[token] : null;

  if (url.pathname === '/api/register' && req.method === 'POST') {
    const { username, password, name } = data;
    if (!username || !password || db.users[username]) {
      res.writeHead(400);
      return res.end(JSON.stringify({ error: 'Invalid or taken username' }));
    }
    db.users[username] = {
      username,
      name: name || username,
      password: hash(password),
      bio: '',
      following: [],
      created: Date.now()
    };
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
    res.end(JSON.stringify({ username: u.username, name: u.name, bio: u.bio || '', following: u.following || [] }));
    return;
  }

  if (url.pathname === '/api/posts' && req.method === 'GET') {
    const now = Date.now();
    db.stories = db.stories.filter(s => now - s.created < 24 * 60 * 60 * 1000);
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
      image: data.image || null,
      video: data.video || null,
      likes: [],
      comments: [],
      created: Date.now()
    };
    db.posts.push(post);
    // Notify followers
    Object.values(db.users).forEach(u => {
      if (u.following && u.following.includes(user) && u.username !== user) {
        db.notifications.push({
          id: randomUUID().slice(0, 8),
          user: u.username,
          type: 'new_post',
          from: user,
          text: `${db.users[user].name} posted`,
          created: Date.now(),
          read: false
        });
      }
    });
    save();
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

  if (url.pathname === '/api/stories' && req.method === 'GET') {
    const now = Date.now();
    const stories = db.stories.filter(s => now - s.created < 24 * 60 * 60 * 1000)
      .map(s => ({ ...s, authorName: db.users[s.author]?.name || s.author }));
    res.end(JSON.stringify(stories));
    return;
  }

  if (url.pathname === '/api/stories' && req.method === 'POST') {
    if (!user) { res.writeHead(401); return res.end(JSON.stringify({ error: 'Unauthorized' })); }
    const story = {
      id: randomUUID().slice(0, 8),
      author: user,
      text: data.text || '',
      image: data.image || null,
      created: Date.now()
    };
    db.stories.push(story);
    save();
    res.end(JSON.stringify(story));
    return;
  }

  if (url.pathname === '/api/search' && req.method === 'GET') {
    const q = (url.searchParams.get('q') || '').toLowerCase();
    const users = Object.values(db.users)
      .filter(u => u.username.toLowerCase().includes(q) || (u.name || '').toLowerCase().includes(q))
      .map(u => ({ username: u.username, name: u.name }))
      .slice(0, 20);
    const posts = db.posts
      .filter(p => (p.text || '').toLowerCase().includes(q))
      .slice(-20)
      .reverse()
      .map(p => ({ ...p, authorName: db.users[p.author]?.name || p.author }));
    res.end(JSON.stringify({ users, posts }));
    return;
  }

  if (url.pathname === '/api/notifications' && req.method === 'GET') {
    if (!user) { res.writeHead(401); return res.end(JSON.stringify({ error: 'Unauthorized' })); }
    const notes = db.notifications.filter(n => n.user === user).slice(-30).reverse();
    res.end(JSON.stringify(notes));
    return;
  }

  if (url.pathname === '/api/notifications/read' && req.method === 'POST') {
    if (!user) { res.writeHead(401); return res.end(JSON.stringify({ error: 'Unauthorized' })); }
    db.notifications.forEach(n => { if (n.user === user) n.read = true; });
    save();
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/api/admin/users' && req.method === 'GET') {
    if (!user || user !== 'admin') { res.writeHead(403); return res.end(JSON.stringify({ error: 'Forbidden' })); }
    const users = Object.values(db.users).map(u => ({ username: u.username, name: u.name, created: u.created }));
    res.end(JSON.stringify(users));
    return;
  }

  if (url.pathname === '/api/admin/delete-post' && req.method === 'POST') {
    if (!user || (user !== 'admin' && user !== 'felicitious')) { res.writeHead(403); return res.end(JSON.stringify({ error: 'Forbidden' })); }
    const id = data.id;
    db.posts = db.posts.filter(p => p.id !== id);
    save();
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/api/admin/delete-user' && req.method === 'POST') {
    if (!user || user !== 'admin') { res.writeHead(403); return res.end(JSON.stringify({ error: 'Forbidden' })); }
    const username = data.username;
    if (username === 'admin') { res.writeHead(400); return res.end(JSON.stringify({ error: 'Cannot delete admin' })); }
    delete db.users[username];
    db.posts = db.posts.filter(p => p.author !== username);
    save();
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === '/api/follow' && req.method === 'POST') {
    if (!user) { res.writeHead(401); return res.end(JSON.stringify({ error: 'Unauthorized' })); }
    const target = data.username;
    if (!db.users[target] || target === user) {
      res.writeHead(400);
      return res.end(JSON.stringify({ error: 'Invalid' }));
    }
    const u = db.users[user];
    if (!u.following) u.following = [];
    if (!u.following.includes(target)) u.following.push(target);
    else u.following = u.following.filter(f => f !== target);
    save();
    res.end(JSON.stringify({ following: u.following }));
    return;
  }

  res.writeHead(404);
  res.end(JSON.stringify({ error: 'Not found' }));
}

const wss = new WebSocketServer({ server });
const clients = new Map();

wss.on('connection', (ws) => {
  const id = randomUUID().slice(0, 8);
  clients.set(ws, { id, username: null, lastPing: Date.now() });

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
      const username = db.sessions[msg.token];
      if (username) {
        client.username = username;
        ws.send(JSON.stringify({ type: 'auth-ok', username }));
      }
      return;
    }

    if (msg.type === 'chat' && client.username && msg.text) {
      const chatMsg = {
        type: 'chat',
        from: client.username,
        name: db.users[client.username]?.name || client.username,
        text: msg.text,
        time: Date.now()
      };
      const data = JSON.stringify(chatMsg);
      for (const [cws] of clients) {
        if (cws.readyState === 1) cws.send(data);
      }
    }

    if (msg.type === 'dm' && client.username && msg.to && msg.text) {
      const dm = {
        type: 'dm',
        from: client.username,
        to: msg.to,
        name: db.users[client.username]?.name || client.username,
        text: msg.text,
        time: Date.now()
      };
      db.dms.push(dm);
      save();
      const data = JSON.stringify(dm);
      for (const [cws, c] of clients) {
        if (cws.readyState === 1 && (c.username === msg.to || c.username === client.username)) {
          cws.send(data);
        }
      }
    }

    if (msg.type === 'typing' && client.username && msg.to) {
      const data = JSON.stringify({ type: 'typing', from: client.username, typing: msg.typing });
      for (const [cws, c] of clients) {
        if (cws.readyState === 1 && c.username === msg.to) cws.send(data);
      }
    }

    if ((msg.type === 'offer' || msg.type === 'answer' || msg.type === 'ice') && client.username && msg.to) {
      const data = JSON.stringify({ ...msg, from: client.username });
      for (const [cws, c] of clients) {
        if (cws.readyState === 1 && c.username === msg.to) cws.send(data);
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
