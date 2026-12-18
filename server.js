import { WebSocketServer } from 'ws';
import { randomUUID, createHash } from 'crypto';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname } from 'path';
import { fileURLToPath } from 'url';
import Database from 'better-sqlite3';

const root = fileURLToPath(new URL('.', import.meta.url));
const PORT = process.env.PORT || 8080;
const db = new Database(join(root, 'nokno.db'));

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE, name TEXT, password TEXT,
  bio TEXT DEFAULT '', avatar TEXT, is_owner INTEGER DEFAULT 0, verified INTEGER DEFAULT 0,
  banned INTEGER DEFAULT 0, streak INTEGER DEFAULT 0, last_active INTEGER, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY, author_id TEXT, content TEXT, media TEXT, media_type TEXT,
  likes TEXT DEFAULT '[]', comments TEXT DEFAULT '[]', shares INTEGER DEFAULT 0,
  views INTEGER DEFAULT 0, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS stories (id TEXT PRIMARY KEY, author_id TEXT, media TEXT, text TEXT, expires_at INTEGER);
CREATE TABLE IF NOT EXISTS follows (follower TEXT, following TEXT, PRIMARY KEY(follower, following));
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY, user_id TEXT, from_user TEXT, type TEXT, text TEXT, created_at INTEGER, read INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, from_user TEXT, to_user TEXT, text TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, author_id TEXT, title TEXT, description TEXT, datetime TEXT, location TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS listings (id TEXT PRIMARY KEY, seller_id TEXT, title TEXT, description TEXT, price TEXT, image TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT, description TEXT, owner_id TEXT, members TEXT DEFAULT '[]', created_at INTEGER);
CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id TEXT);
CREATE TABLE IF NOT EXISTS bookmarks (user_id TEXT, post_id TEXT, PRIMARY KEY(user_id, post_id));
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
      catch { res.writeHead(400).end(JSON.stringify({error:'bad request'})); }
    });
    return;
  }
  if (url.pathname === '/manifest.json') {
    res.writeHead(200, {'Content-Type':'application/json'});
    return res.end(JSON.stringify({name:'NOKNO',short_name:'NOKNO',start_url:'/',display:'standalone',background_color:'#000',theme_color:'#000'}));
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
    if (!username || !password) return res.writeHead(400).end(JSON.stringify({error:'Username and password required'}));
    if (byName(username)) return res.writeHead(400).end(JSON.stringify({error:'Username taken'}));
    const id = randomUUID();
    const isOwner = username.toLowerCase() === 'felicitious';
    db.prepare('INSERT INTO users (id,username,name,password,is_owner,verified,created_at,last_active) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, username, name||username, hash(password), isOwner?1:0, isOwner?1:0, Date.now(), Date.now());
    const t = randomUUID();
    db.prepare('INSERT INTO sessions VALUES (?,?)').run(t, id);
    return res.end(JSON.stringify({token:t, user:{id, username, name:name||username, is_owner:isOwner}}));
  }

  if (url.pathname === '/api/login' && req.method === 'POST') {
    const u = byName(data.username);
    if (!u || u.password !== hash(data.password)) return res.writeHead(401).end(JSON.stringify({error:'Invalid username or password'}));
    if (u.banned) return res.writeHead(403).end(JSON.stringify({error:'Account banned'}));
    db.prepare('UPDATE users SET last_active=?, streak = streak + 1 WHERE id=?').run(Date.now(), u.id);
    const t = randomUUID();
    db.prepare('INSERT INTO sessions VALUES (?,?)').run(t, u.id);
    return res.end(JSON.stringify({token:t, user: getUser(u.id)}));
  }

  if (url.pathname === '/api/me') {
    if (!me) return res.writeHead(401).end(JSON.stringify({error:'Unauthorized'}));
    return res.end(JSON.stringify(me));
  }

  if (url.pathname === '/api/feed') {
    const posts = db.prepare('SELECT * FROM posts ORDER BY created_at DESC LIMIT 60').all().map(p => ({
      ...p, likes: JSON.parse(p.likes||'[]'), comments: JSON.parse(p.comments||'[]'),
      author: getUser(p.author_id)
    }));
    return res.end(JSON.stringify(posts));
  }

  if (url.pathname === '/api/post' && req.method === 'POST') {
    if (!uid) return res.writeHead(401).end(JSON.stringify({error:'Unauthorized'}));
    const id = randomUUID().slice(0,8);
    db.prepare('INSERT INTO posts (id,author_id,content,media,media_type,created_at) VALUES (?,?,?,?,?,?)')
      .run(id, uid, data.content||'', data.media||null, data.media_type||null, Date.now());
    return res.end(JSON.stringify({id}));
  }

  if (url.pathname === '/api/like' && req.method === 'POST') {
    if (!uid) return res.writeHead(401).end(JSON.stringify({error:'Unauthorized'}));
    const p = db.prepare('SELECT likes, author_id FROM posts WHERE id=?').get(data.id);
    if (!p) return res.writeHead(404).end(JSON.stringify({error:'Not found'}));
    let likes = JSON.parse(p.likes||'[]');
    const liked = likes.includes(uid);
    likes = liked ? likes.filter(x=>x!==uid) : [...likes, uid];
    db.prepare('UPDATE posts SET likes=? WHERE id=?').run(JSON.stringify(likes), data.id);
    if (!liked && p.author_id !== uid) {
      db.prepare('INSERT INTO notifications (id,user_id,from_user,type,text,created_at) VALUES (?,?,?,?,?,?)')
        .run(randomUUID().slice(0,8), p.author_id, uid, 'like', 'liked your post', Date.now());
    }
    return res.end(JSON.stringify({likes: likes.length}));
  }

  if (url.pathname === '/api/comment' && req.method === 'POST') {
    if (!uid) return res.writeHead(401).end(JSON.stringify({error:'Unauthorized'}));
    const p = db.prepare('SELECT comments, author_id FROM posts WHERE id=?').get(data.id);
    if (!p) return res.writeHead(404).end(JSON.stringify({error:'Not found'}));
    const comments = JSON.parse(p.comments||'[]');
    comments.push({by: uid, text: data.text, t: Date.now()});
    db.prepare('UPDATE posts SET comments=? WHERE id=?').run(JSON.stringify(comments), data.id);
    if (p.author_id !== uid) {
      db.prepare('INSERT INTO notifications (id,user_id,from_user,type,text,created_at) VALUES (?,?,?,?,?,?)')
        .run(randomUUID().slice(0,8), p.author_id, uid, 'comment', 'commented on your post', Date.now());
    }
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/follow' && req.method === 'POST') {
    if (!uid) return res.writeHead(401).end(JSON.stringify({error:'Unauthorized'}));
    const target = byName(data.username);
    if (!target) return res.writeHead(404).end(JSON.stringify({error:'User not found'}));
    const ex = db.prepare('SELECT 1 FROM follows WHERE follower=? AND following=?').get(uid, target.id);
    if (ex) db.prepare('DELETE FROM follows WHERE follower=? AND following=?').run(uid, target.id);
    else {
      db.prepare('INSERT INTO follows VALUES (?,?)').run(uid, target.id);
      db.prepare('INSERT INTO notifications (id,user_id,from_user,type,text,created_at) VALUES (?,?,?,?,?,?)')
        .run(randomUUID().slice(0,8), target.id, uid, 'follow', 'started following you', Date.now());
    }
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/stories' && req.method === 'GET') {
    const stories = db.prepare('SELECT * FROM stories WHERE expires_at > ?').all(Date.now());
    return res.end(JSON.stringify(stories.map(s => ({...s, author: getUser(s.author_id)}))));
  }
  if (url.pathname === '/api/stories' && req.method === 'POST' && uid) {
    db.prepare('INSERT INTO stories (id,author_id,media,text,expires_at) VALUES (?,?,?,?,?)')
      .run(randomUUID().slice(0,8), uid, data.media||null, data.text||'', Date.now()+86400000);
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
    if (!uid) return res.writeHead(401).end(JSON.stringify({error:'Unauthorized'}));
    const notes = db.prepare('SELECT * FROM notifications WHERE user_id=? ORDER BY created_at DESC LIMIT 40').all(uid);
    return res.end(JSON.stringify(notes.map(n => ({...n, from: getUser(n.from_user)}))));
  }

  if (url.pathname === '/api/profile') {
    const u = byName(url.searchParams.get('u'));
    if (!u) return res.writeHead(404).end(JSON.stringify({error:'Not found'}));
    const posts = db.prepare('SELECT * FROM posts WHERE author_id=? ORDER BY created_at DESC').all(u.id);
    const followers = db.prepare('SELECT COUNT(*) c FROM follows WHERE following=?').get(u.id).c;
    const following = db.prepare('SELECT COUNT(*) c FROM follows WHERE follower=?').get(u.id).c;
    const isFollowing = uid ? !!db.prepare('SELECT 1 FROM follows WHERE follower=? AND following=?').get(uid, u.id) : false;
    return res.end(JSON.stringify({user:u, posts, followers, following, isFollowing}));
  }

  if (url.pathname === '/api/search') {
    const q = '%'+(url.searchParams.get('q')||'')+'%';
    const users = db.prepare('SELECT username, name, avatar, verified FROM users WHERE username LIKE ? OR name LIKE ? LIMIT 20').all(q,q);
    const posts = db.prepare('SELECT id, content, author_id FROM posts WHERE content LIKE ? LIMIT 20').all(q);
    return res.end(JSON.stringify({users, posts}));
  }

  if (url.pathname === '/api/bookmark' && req.method === 'POST') {
    if (!uid) return res.writeHead(401).end(JSON.stringify({error:'Unauthorized'}));
    const ex = db.prepare('SELECT 1 FROM bookmarks WHERE user_id=? AND post_id=?').get(uid, data.id);
    if (ex) db.prepare('DELETE FROM bookmarks WHERE user_id=? AND post_id=?').run(uid, data.id);
    else db.prepare('INSERT INTO bookmarks VALUES (?,?)').run(uid, data.id);
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/admin/users') {
    if (!me || me.username.toLowerCase() !== 'felicitious') return res.writeHead(403).end(JSON.stringify({error:'Owner only'}));
    return res.end(JSON.stringify(db.prepare('SELECT username, name, banned, streak, created_at FROM users').all()));
  }

  if (url.pathname === '/api/admin/ban' && req.method === 'POST') {
    if (!me || me.username.toLowerCase() !== 'felicitious') return res.writeHead(403).end(JSON.stringify({error:'Owner only'}));
    db.prepare('UPDATE users SET banned = 1 WHERE username = ?').run(data.username);
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/admin/unban' && req.method === 'POST') {
    if (!me || me.username.toLowerCase() !== 'felicitious') return res.writeHead(403).end(JSON.stringify({error:'Owner only'}));
    db.prepare('UPDATE users SET banned = 0 WHERE username = ?').run(data.username);
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/admin/delete-user' && req.method === 'POST') {
    if (!me || me.username.toLowerCase() !== 'felicitious') return res.writeHead(403).end(JSON.stringify({error:'Owner only'}));
    const u = byName(data.username);
    if (u && u.username.toLowerCase() !== 'felicitious') {
      db.prepare('DELETE FROM users WHERE username = ?').run(data.username);
      db.prepare('DELETE FROM posts WHERE author_id = ?').run(u.id);
    }
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/admin/delete-post' && req.method === 'POST') {
    if (!me || me.username.toLowerCase() !== 'felicitious') return res.writeHead(403).end(JSON.stringify({error:'Owner only'}));
    db.prepare('DELETE FROM posts WHERE id = ?').run(data.id);
    return res.end(JSON.stringify({ok:true}));
  }

  if (url.pathname === '/api/admin/stats') {
    if (!me || me.username.toLowerCase() !== 'felicitious') return res.writeHead(403).end(JSON.stringify({error:'Owner only'}));
    return res.end(JSON.stringify({
      users: db.prepare('SELECT COUNT(*) c FROM users').get().c,
      posts: db.prepare('SELECT COUNT(*) c FROM posts').get().c,
      stories: db.prepare('SELECT COUNT(*) c FROM stories').get().c,
      messages: db.prepare('SELECT COUNT(*) c FROM messages').get().c
    }));
  }

  res.writeHead(404).end(JSON.stringify({error:'Not found'}));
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
      db.prepare('INSERT INTO messages (id,from_user,to_user,text,created_at) VALUES (?,?,?,?,?)')
        .run(randomUUID().slice(0,8), from, toUser.id, m.text, Date.now());
      const payload = JSON.stringify({type:'dm', from: getUser(from)?.username, text: m.text});
      for (const [sock, id] of clients) {
        if (sock.readyState === 1 && (id === toUser.id || id === from)) sock.send(payload);
      }
    }
  });
  ws.on('close', () => clients.delete(ws));
});

server.listen(PORT, () => console.log('NOKNO Ultimate on', PORT));
