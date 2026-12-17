let token = localStorage.getItem('nokno');
let me = null;
let ws;

const $ = id => document.getElementById(id);

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...opts, headers });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

function file64(f) {
  return new Promise(r => { if (!f) return r(null); const rd = new FileReader(); rd.onload = () => r(rd.result); rd.readAsDataURL(f); });
}

async function reg() {
  try {
    const d = await api('/api/register', { method: 'POST', body: JSON.stringify({
      username: $('r-user').value.trim(), name: $('r-name').value.trim(), password: $('r-pass').value
    })});
    token = d.token; localStorage.setItem('nokno', token); me = d.user; start();
  } catch (e) { alert(e.message); }
}

async function log() {
  try {
    const d = await api('/api/login', { method: 'POST', body: JSON.stringify({
      username: $('l-user').value.trim(), password: $('l-pass').value
    })});
    token = d.token; localStorage.setItem('nokno', token); me = d.user; start();
  } catch (e) { alert(e.message); }
}

function start() {
  $('auth').style.display = 'none';
  $('main').style.display = 'block';
  $('nav').style.display = 'flex';
  $('user').innerHTML = me.name + ' <button class="ghost" onclick="logout()">Out</button>';
  if (me.username.toLowerCase() === 'felicitious') $('admin-btn').style.display = 'inline';
  loadFeed();
  loadStoriesBar();
  connect();
}

function logout() { localStorage.removeItem('nokno'); location.reload(); }

function connect() {
  const p = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(p + '://' + location.host);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }));
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.type === 'dm') alert(m.from + ': ' + m.text);
  };
}

async function post() {
  const content = $('post-text').value.trim();
  const f = $('post-file').files[0];
  const media = await file64(f);
  const media_type = f?.type.startsWith('video') ? 'video' : 'image';
  await api('/api/post', { method: 'POST', body: JSON.stringify({ content, media, media_type }) });
  $('post-text').value = '';
  loadFeed();
}

async function loadFeed() {
  const posts = await api('/api/feed');
  $('feed').innerHTML = posts.map(p => `
    <div class="card">
      <div class="row">
        <div class="avatar"></div>
        <div>
          <b onclick="profile('${p.author.username}')">${p.author.name}</b>
          ${p.author.verified ? ' ✓' : ''}
          <div style="font-size:13px;color:#888">@${p.author.username}</div>
        </div>
      </div>
      <p>${p.content || ''}</p>
      ${p.media && p.media_type !== 'video' ? `<img src="${p.media}">` : ''}
      ${p.media && p.media_type === 'video' ? `<video src="${p.media}" controls style="width:100%"></video>` : ''}
      <div>
        <button class="ghost like" onclick="like('${p.id}')">♥ ${p.likes.length}</button>
        <button class="ghost" onclick="comment('${p.id}')">💬</button>
      </div>
      ${(p.comments || []).slice(-2).map(c => `<div style="font-size:14px;color:#aaa"><b>${c.by.slice(0,6)}</b> ${c.text}</div>`).join('')}
    </div>
  `).join('');
}

async function like(id) {
  await api('/api/like', { method: 'POST', body: JSON.stringify({ id }) });
  loadFeed();
}

async function comment(id) {
  const text = prompt('Comment:');
  if (text) { await api('/api/comment', { method: 'POST', body: JSON.stringify({ id, text }) }); loadFeed(); }
}

async function loadStoriesBar() {
  const stories = await api('/api/stories');
  $('stories-bar').innerHTML = stories.slice(0, 8).map(s => `
    <div class="story">
      <div class="ring"><div class="avatar" style="width:56px;height:56px"></div></div>
      <div>${s.author?.name?.split(' ')[0] || 'Story'}</div>
    </div>
  `).join('') || '<div style="padding:12px;color:#666">No stories</div>';
}

async function loadStories() {
  const stories = await api('/api/stories');
  $('feed').innerHTML = stories.map(s => `
    <div class="card">${s.media ? `<img src="${s.media}">` : ''}<div>${s.author?.name}</div></div>
  `).join('') || '<div class="card">No stories</div>';
}

async function loadNotifs() {
  const n = await api('/api/notifications');
  $('feed').innerHTML = n.map(x => `<div class="card">${x.from?.name || 'Someone'} ${x.text}</div>`).join('') || '<div class="card">No alerts</div>';
}

async function showProfile() { profile(me.username); }

async function profile(u) {
  const d = await api('/api/profile?u=' + u);
  $('feed').innerHTML = `
    <div class="card">
      <h2>${d.user.name} ${d.user.verified ? '✓' : ''}</h2>
      <div>@${d.user.username}</div>
      <p>${d.user.bio || ''}</p>
      <div>${d.followers} followers · ${d.following} following · Streak: ${d.user.streak || 0}</div>
      ${u !== me.username ? `<button onclick="follow('${u}')">${d.isFollowing ? 'Unfollow' : 'Follow'}</button>` : ''}
    </div>
    ${d.posts.map(p => `<div class="card">${p.content || ''}</div>`).join('')}
  `;
}

async function follow(u) {
  await api('/api/follow', { method: 'POST', body: JSON.stringify({ username: u }) });
  profile(u);
}

async function admin() {
  const users = await api('/api/admin/users');
  $('feed').innerHTML = '<h3>Admin</h3>' + users.map(u => `
    <div class="card">${u.name} (@${u.username}) Streak:${u.streak} ${u.banned ? 'BANNED' : ''}
      <button onclick="ban('${u.username}')">Ban</button>
    </div>
  `).join('');
}

async function ban(u) {
  await api('/api/admin/ban', { method: 'POST', body: JSON.stringify({ username: u }) });
  admin();
}

if (token) api('/api/me').then(u => { me = u; start(); }).catch(() => localStorage.removeItem('nokno'));
