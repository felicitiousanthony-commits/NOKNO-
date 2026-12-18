import { WebSocketServer } from 'ws';
import { randomUUID, createHash } from 'crypto';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname } from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';
import { RtcTokenBuilder, RtcRole } from 'agora-token';

const root = fileURLToPath(new URL('.', import.meta.url));
const PORT = process.env.PORT || 8080;
const db = new Database(join(root, 'nokno.db'));

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, name TEXT, password TEXT,
  bio TEXT DEFAULT '', avatar TEXT, is_owner INTEGER DEFAULT 0, verified INTEGER DEFAULT 0,
  banned INTEGER DEFAULT 0, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY, author_id TEXT, content TEXT, media TEXT, media_type TEXT,
  reactions TEXT DEFAULT '{}', comments TEXT DEFAULT '[]', privacy TEXT DEFAULT 'public',
  created_at INTEGER
);
CREATE TABLE IF NOT EXISTS stories (id TEXT PRIMARY KEY, author_id TEXT, media TEXT, expires_at INTEGER);
CREATE TABLE IF NOT EXISTS follows (follower TEXT, following TEXT, PRIMARY KEY(follower, following));
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, user_id TEXT, from_user TEXT, type TEXT, text TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, from_user TEXT, to_user TEXT, text TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, author_id TEXT, title TEXT, description TEXT, datetime TEXT, location TEXT, going TEXT DEFAULT '[]', created_at INTEGER);
CREATE TABLE IF NOT EXISTS listings (id TEXT PRIMARY KEY, seller_id TEXT, title TEXT, description TEXT, price TEXT, image TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT, description TEXT, owner_id TEXT, members TEXT DEFAULT '[]', created_at INTEGER);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT);
CREATE TABLE IF NOT EXISTS saved (user_id TEXT, post_id TEXT, PRIMARY KEY(user_id, post_id));
`);

const hash = p => createHash('sha256').update(p).digest('hex');
const getUser = id => db.prepare('SELECT * FROM users WHERE id=?').get(id);
const byName = n => db.prepare('SELECT * FROM users WHERE username=? COLLATE NOCASE').get(n);

const server = createServer((req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname.startsWith('/api/')) {
    res.setHeader('Content-Type', 'application/json');
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      try { handle(req, res, url, body ? JSON.parse(body) : {}); }
      catch { res.writeHead(400).end(JSON.stringify({error:'bad'})); }
    });
    return;
  }
  const file = join(root, 'public', url.pathname === '/' ? 'index.html' : url.pathname);
  if (!existsSync(file)) { res.writeHead(404).end('Not found'); return; }
  const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css'};
  res.writeHead(200, {'Content-Type': mime[extname(file)] || 'text/plain'});
  res.end(readFileSync(file));
});

function handle(req, res, url, data) {
  const token = req.headers.authorization?.replace('Bearer ','');
  const sess = token ? db.prepare('SELECT user_id FROM sessions WHERE token=?').get(token) : null;
  const uid = sess?.user_id;
  const me = uid ? getUser(uid) : null;

  if (url.pathname === '/api/register' && req.method === 'POST') {
    const {username, password, name} = data;
    if (!username || !password) return res.writeHead(400).end(JSON.stringify({error:'required'}));
    if (byName(username)) return res.writeHead(400).end(JSON.stringify({error:'taken'}));
    const id = randomUUID();
    const isOwner = username.toLowerCase() === 'felicitious';
    db.prepare('INSERT INTO users (id,username,name,password,is_owner,verified,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(id, username, name||username, hash(password), isOwner?1:0, isOwner?1:0, Date.now());
    const t = randomUUID();
    db.prepare('INSERT INTO sessions VALUES (?,?)').run(t, id);
    return res.end(JSON.stringify({token:t, user:{id, username, name:name||username, is_owner:isOwner}}));
  }

  if (url.pathname === '/api/login' && req.method === 'POST') {
    const u = byName(data.username);
    if (!u || u.password !== hash(data.password)) return res.writeHead(401).end(JSON.stringify({error:'invalid'}));
    const t = randomUUID();
    db.prepare('INSERT INTO sessions VALUES (?,?)').run(t, u.id);
    return res.end(JSON.stringify({token:t, user:u}));
  }

  if (url.pathname === '/api/me') {
    if (!me) return res.writeHead(401).end(JSON.stringify({error:'auth'}));
    return res.end(JSON.stringify(me));
  }

  if (url.pathname === '/api/feed') {
    const posts = db.prepare('SELECT * FROM posts ORDER BY created_at DESC LIMIT 50').all().map(p => ({
      ...p, reactions: JSON.parse(p.reactions||'{}'), comments: JSON.parse(p.comments||'[]'),
      author: getUser(p.author_id)
    }));
    return res.end(JSON.stringify(posts));
  }

  if (url.pathname === '/api/post' && req.method === 'POST') {
    if (!uid) return res.writeHead(401).end(JSON.stringify({error:'auth'}));
    const id = randomUUID().slice(0,8);
    db.prepare('INSERT INTO posts (id,author_id,content,media,media_type,privacy,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(id, uid, data.content||'', data.media||null, data.media_type||null, data.privacy||'public', Date.now());
    return res.end(JSON.stringify({id}));
  }

  if (url.pathname === '/api/react' && req.method === 'POST') {
    if (!uid) return res.writeHead(401).end(JSON.stringify({error:'auth'}));
    const p = db.prepare('SELECT reactions FROM posts WHERE id=?').get(data.id);
    if (!p) return res.writeHead(404).end(JSON.stringify({error:'none'}));
    const reactions = JSON.parse(p.reactions||'{}');
    reactions[uid] = data.reaction;
    db.prepare('UPDATE posts SET reactions=? WHERE id=?').run(JSON.stringify(reactions), data.id);
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/comment' && req.method === 'POST') {
    if (!uid) return res.writeHead(401).end(JSON.stringify({error:'auth'}));
    const p = db.prepare('SELECT comments FROM posts WHERE id=?').get(data.id);
    if (!p) return res.writeHead(404).end(JSON.stringify({error:'none'}));
    const comments = JSON.parse(p.comments||'[]');
    comments.push({by: uid, text: data.text, t: Date.now()});
    db.prepare('UPDATE posts SET comments=? WHERE id=?').run(JSON.stringify(comments), data.id);
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/save' && req.method === 'POST') {
    if (!uid) return res.writeHead(401).end(JSON.stringify({error:'auth'}));
    const ex = db.prepare('SELECT 1 FROM saved WHERE user_id=? AND post_id=?').get(uid, data.id);
    if (ex) db.prepare('DELETE FROM saved WHERE user_id=? AND post_id=?').run(uid, data.id);
    else db.prepare('INSERT INTO saved VALUES (?,?)').run(uid, data.id);
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/follow' && req.method === 'POST') {
    if (!uid) return res.writeHead(401).end(JSON.stringify({error:'auth'}));
    const target = byName(data.username);
    if (!target) return res.writeHead(404).end(JSON.stringify({error:'none'}));
    const ex = db.prepare('SELECT 1 FROM follows WHERE follower=? AND following=?').get(uid, target.id);
    if (ex) db.prepare('DELETE FROM follows WHERE follower=? AND following=?').run(uid, target.id);
    else db.prepare('INSERT INTO follows VALUES (?,?)').run(uid, target.id);
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/stories' && req.method === 'GET') {
    return res.end(JSON.stringify(db.prepare('SELECT * FROM stories WHERE expires_at > ?').all(Date.now()).map(s => ({...s, author: getUser(s.author_id)}))));
  }
  if (url.pathname === '/api/stories' && req.method === 'POST' && uid) {
    db.prepare('INSERT INTO stories (id,author_id,media,expires_at) VALUES (?,?,?,?)').run(randomUUID().slice(0,8), uid, data.media, Date.now()+86400000);
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/events' && req.method === 'GET') return res.end(JSON.stringify(db.prepare('SELECT * FROM events ORDER BY created_at DESC').all()));
  if (url.pathname === '/api/events' && req.method === 'POST' && uid) {
    db.prepare('INSERT INTO events (id,author_id,title,description,datetime,location,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(randomUUID().slice(0,8), uid, data.title, data.description||'', data.datetime||'', data.location||'', Date.now());
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/listings' && req.method === 'GET') return res.end(JSON.stringify(db.prepare('SELECT * FROM listings ORDER BY created_at DESC').all()));
  if (url.pathname === '/api/listings' && req.method === 'POST' && uid) {
    db.prepare('INSERT INTO listings (id,seller_id,title,description,price,image,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(randomUUID().slice(0,8), uid, data.title, data.description||'', data.price||'', data.image||null, Date.now());
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/groups' && req.method === 'GET') return res.end(JSON.stringify(db.prepare('SELECT * FROM groups').all()));
  if (url.pathname === '/api/groups' && req.method === 'POST' && uid) {
    db.prepare('INSERT INTO groups (id,name,description,owner_id,members,created_at) VALUES (?,?,?,?,?,?)')
      .run(randomUUID().slice(0,8), data.name, data.description||'', uid, JSON.stringify([uid]), Date.now());
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/notifications') {
    if (!uid) return res.writeHead(401).end(JSON.stringify({error:'auth'}));
    return res.end(JSON.stringify(db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 30').all(uid)));
  }

  if (url.pathname === '/api/profile') {
    const u = byName(url.searchParams.get('u'));
    if (!u) return res.writeHead(404).end(JSON.stringify({error:'none'}));
    const posts = db.prepare('SELECT * FROM posts WHERE author_id=? ORDER BY created_at DESC').all(u.id);
    const followers = db.prepare('SELECT COUNT(*) c FROM follows WHERE following=?').get(u.id).c;
    const following = db.prepare('SELECT COUNT(*) c FROM follows WHERE follower=?').get(u.id).c;
    const isFollowing = uid ? !!db.prepare('SELECT 1 FROM follows WHERE follower=? AND following=?').get(uid, u.id) : false;
    return res.end(JSON.stringify({user:u, posts, followers, following, isFollowing}));
  }

  if (url.pathname === '/api/search') {
    const q = '%'+(url.searchParams.get('q')||'')+'%';
    return res.end(JSON.stringify({
      users: db.prepare('SELECT username, name FROM users WHERE username LIKE ? OR name LIKE ? LIMIT 15').all(q,q),
      posts: db.prepare('SELECT id, content FROM posts WHERE content LIKE ? LIMIT 15').all(q)
    }));
  }

  if (url.pathname === '/api/admin/users') {
    if (!me || me.username.toLowerCase() !== 'felicitious') return res.writeHead(403).end(JSON.stringify({error:'owner'}));
    return res.end(JSON.stringify(db.prepare('SELECT username, name, banned FROM users').all()));
  }
  if (url.pathname === '/api/admin/ban' && req.method === 'POST') {
    if (!me || me.username.toLowerCase() !== 'felicitious') return res.writeHead(403).end(JSON.stringify({error:'owner'}));
    db.prepare('UPDATE users SET banned=1 WHERE username=?').run(data.username);
    return res.end(JSON.stringify({ok:true}));
  }

  res.writeHead(404).end(JSON.stringify({error:'none'}));
}

const wss = new WebSocketServer({ server });
const clients = new Map();
wss.on('connection', ws => {
  clients.set(ws, null);
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (m.type === 'auth') {
      const s = db.prepare('SELECT user_id FROM sessions WHERE token=?').get(m.token);
      if (s) clients.set(ws, s.user_id);
    }
    if (m.type === 'dm' && clients.get(ws) && m.to && m.text) {
      const from = clients.get(ws);
      const toUser = byName(m.to);
      if (!toUser) return;
      db.prepare('INSERT INTO messages (id,from_user,to_user,text,created_at) VALUES (?,?,?,?,?)').run(randomUUID().slice(0,8), from, toUser.id, m.text, Date.now());
      const payload = JSON.stringify({type:'dm', from: getUser(from)?.username, text: m.text});
      for (const [sock, id] of clients) {
        if (sock.readyState === 1 && (id === toUser.id || id === from)) sock.send(payload);
      }
    }
  });
  ws.on('close', () => clients.delete(ws));
});

server.listen(PORT, () => console.log('NOKNO full features on', PORT));
