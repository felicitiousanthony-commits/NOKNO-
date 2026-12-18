let token = localStorage.getItem('nokno_token');
let me = null;
let ws;

const $ = id => document.getElementById(id);

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...opts, headers });
  const text = await res.text();
  if (!res.ok) throw new Error(text || 'Error');
  return text ? JSON.parse(text) : {};
}

function toBase64(file) {
  return new Promise(r => { if (!file) return r(null); const rd = new FileReader(); rd.onload = () => r(rd.result); rd.readAsDataURL(file); });
}

async function register() {
  try {
    const d = await api('/api/register', { method: 'POST', body: JSON.stringify({
      username: $('reg-user').value.trim(),
      name: $('reg-name').value.trim(),
      password: $('reg-pass').value
    })});
    token = d.token; localStorage.setItem('nokno_token', token); me = d.user; start();
  } catch (e) { alert(e.message); }
}

async function login() {
  try {
    const d = await api('/api/login', { method: 'POST', body: JSON.stringify({
      username: $('login-user').value.trim(),
      password: $('login-pass').value
    })});
    token = d.token; localStorage.setItem('nokno_token', token); me = d.user; start();
  } catch (e) { alert(e.message); }
}

function start() {
  $('auth').style.display = 'none';
  $('main').style.display = 'block';
  $('bottom-nav').style.display = 'flex';
  $('header-user').innerHTML = me.name + ' <button class="ghost" onclick="logout()">Out</button>';

  // Force admin for felicitious
  const isOwner = (me.username || '').toLowerCase() === 'felicitious';
  if (isOwner) {
    const btn = document.getElementById('admin-btn');
    if (btn) {
      btn.style.display = 'inline-block';
      btn.style.background = '#ff2d55';
      btn.style.color = 'white';
    }
    // Also add a floating admin button just in case
    const float = document.createElement('button');
    float.textContent = 'ADMIN PANEL';
    float.style.cssText = 'position:fixed; top:60px; right:10px; z-index:999; background:#ff2d55; color:white; padding:10px 16px; border-radius:20px; font-weight:800;';
    float.onclick = () => show('admin');
    document.body.appendChild(float);
  }

  loadFeed();
  connect();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js');
}

function logout() { localStorage.removeItem('nokno_token'); location.reload(); }

function show(view) {
  document.querySelectorAll('[id^="view-"]').forEach(el => el.style.display = 'none');
  $('view-' + view).style.display = 'block';
  document.querySelectorAll('nav button').forEach(b => b.classList.remove('active'));
  event?.target?.classList.add('active');
  if (view === 'home') loadFeed();
  if (view === 'stories') loadStories();
  if (view === 'events') loadEvents();
  if (view === 'market') loadListings();
  if (view === 'groups') loadGroups();
  if (view === 'notifs') loadNotifs();
  if (view === 'profile') loadProfile(me.username);
  if (view === 'admin') loadAdmin();
}

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(proto + '://' + location.host);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }));
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.type === 'dm') {
      const div = document.createElement('div');
      div.className = 'card';
      div.textContent = m.from + ': ' + m.text;
      $('dms').prepend(div);
    }
  };
}

async function createPost() {
  const content = $('composer').value.trim();
  const file = $('media').files[0];
  const media = await toBase64(file);
  const media_type = file?.type.startsWith('video') ? 'video' : 'image';
  await api('/api/post', { method: 'POST', body: JSON.stringify({ content, media, media_type }) });
  $('composer').value = '';
  loadFeed();
}

async function loadFeed() {
  const posts = await api('/api/feed');
  $('feed').innerHTML = posts.map(p => `
    <div class="card">
      <div class="row">
        <div class="avatar"></div>
        <div>
          <b onclick="loadProfile('${p.author.username}')">${p.author.name}</b>
          ${p.author.verified ? ' ✓' : ''}
          <div style="font-size:13px;color:#888">@${p.author.username}</div>
        </div>
      </div>
      <p>${p.content || ''}</p>
      ${p.media && p.media_type !== 'video' ? `<img src="${p.media}" style="max-width:100%;border-radius:8px">` : ''}
      ${p.media && p.media_type === 'video' ? `<video src="${p.media}" controls style="max-width:100%;border-radius:8px"></video>` : ''}
      <button class="ghost" onclick="like('${p.id}')">♥ ${p.likes.length}</button>
      <button class="ghost" onclick="comment('${p.id}')">💬</button>
      <button class="ghost" onclick="bookmark('${p.id}')">🔖</button>
      ${(p.comments||[]).slice(-3).map(c => `<div style="font-size:14px;color:#aaa"><b>${c.by.slice(0,6)}</b> ${c.text}</div>`).join('')}
    </div>
  `).join('');
}

async function like(id) { await api('/api/like', { method: 'POST', body: JSON.stringify({ id }) }); loadFeed(); }
async function comment(id) {
  const text = prompt('Comment:');
  if (text) { await api('/api/comment', { method: 'POST', body: JSON.stringify({ id, text }) }); loadFeed(); }
}
async function bookmark(id) { await api('/api/bookmark', { method: 'POST', body: JSON.stringify({ id }) }); alert('Saved'); }

async function addStory() {
  const media = await toBase64($('story-file').files[0]);
  await api('/api/stories', { method: 'POST', body: JSON.stringify({ media, text: $('story-text').value }) });
  loadStories();
}
async function loadStories() {
  const s = await api('/api/stories');
  $('stories').innerHTML = s.map(x => `<div class="card"><b>${x.author?.name}</b>${x.media?`<img src="${x.media}">`:''}<p>${x.text||''}</p></div>`).join('') || '<div class="card">No stories</div>';
}

async function doSearch() {
  const q = $('search').value.trim();
  const r = await api('/api/search?q=' + encodeURIComponent(q));
  $('search-results').innerHTML = r.users.map(u => `<div class="card" onclick="loadProfile('${u.username}')">${u.name} @${u.username}</div>`).join('') +
    r.posts.map(p => `<div class="card">${p.content}</div>`).join('');
}

async function createEvent() {
  await api('/api/events', { method: 'POST', body: JSON.stringify({
    title: $('ev-title').value, datetime: $('ev-when').value, location: $('ev-where').value, description: $('ev-desc').value
  })});
  loadEvents();
}
async function loadEvents() {
  const e = await api('/api/events');
  $('events').innerHTML = e.map(x => `<div class="card"><b>${x.title}</b><br>${x.datetime} · ${x.location}<br>${x.description}</div>`).join('');
}

async function createListing() {
  const image = await toBase64($('item-img').files[0]);
  await api('/api/listings', { method: 'POST', body: JSON.stringify({
    title: $('item-title').value, price: $('item-price').value, description: $('item-desc').value, image
  })});
  loadListings();
}
async function loadListings() {
  const items = await api('/api/listings');
  $('listings').innerHTML = items.map(i => `<div class="card"><b>${i.title}</b> ${i.price}<br>${i.image?`<img src="${i.image}">`:''}<br>${i.description}</div>`).join('');
}

async function createGroup() {
  await api('/api/groups', { method: 'POST', body: JSON.stringify({
    name: $('g-name').value, description: $('g-desc').value
  })});
  loadGroups();
}
async function loadGroups() {
  const g = await api('/api/groups');
  $('groups').innerHTML = g.map(x => `<div class="card"><b>${x.name}</b><br>${x.description}</div>`).join('');
}

function sendDM() {
  const to = $('dm-to').value.trim(), text = $('dm-text').value.trim();
  if (!to || !text || !ws) return;
  ws.send(JSON.stringify({ type: 'dm', to, text }));
  $('dm-text').value = '';
}

async function loadNotifs() {
  const n = await api('/api/notifications');
  $('notifs').innerHTML = n.map(x => `<div class="card">${x.from?.name || 'Someone'} ${x.text}</div>`).join('') || '<div class="card">No alerts</div>';
}

async function loadProfile(u) {
  const d = await api('/api/profile?u=' + encodeURIComponent(u));
  $('profile').innerHTML = `
    <div class="card">
      <h2>${d.user.name} ${d.user.verified ? '✓' : ''}</h2>
      <div>@${d.user.username}</div>
      <p>${d.user.bio || ''}</p>
      <div>${d.followers} followers · ${d.following} following · Streak ${d.user.streak||0}</div>
      ${u !== me.username ? `<button onclick="follow('${u}')">${d.isFollowing ? 'Unfollow' : 'Follow'}</button>` : ''}
    </div>
    ${d.posts.map(p => `<div class="card">${p.content || ''}</div>`).join('')}
  `;
  show('profile');
}

async function follow(u) {
  await api('/api/follow', { method: 'POST', body: JSON.stringify({ username: u }) });
  loadProfile(u);
}

async function loadAdmin() {
  const stats = await api('/api/admin/stats');
  const users = await api('/api/admin/users');
  $('admin').innerHTML = `
    <div class="card">
      <h2>Owner Admin Panel</h2>
      <p>Users: ${stats.users} · Posts: ${stats.posts} · Stories: ${stats.stories} · Messages: ${stats.messages}</p>
    </div>
    ${users.map(u => `
      <div class="card">
        <b>${u.name}</b> (@${u.username}) ${u.banned ? '<span style="color:#ff2d55">BANNED</span>' : ''}
        <div style="font-size:13px;color:#888">Streak: ${u.streak||0}</div>
        <button onclick="banUser('${u.username}')">Ban</button>
        <button onclick="unbanUser('${u.username}')">Unban</button>
        <button onclick="deleteUser('${u.username}')">Delete</button>
      </div>
    `).join('')}
  `;
}

async function banUser(username) {
  if (username.toLowerCase() === 'felicitious') return alert('Cannot ban owner');
  await api('/api/admin/ban', { method: 'POST', body: JSON.stringify({ username }) });
  loadAdmin();
}

async function unbanUser(username) {
  await api('/api/admin/unban', { method: 'POST', body: JSON.stringify({ username }) });
  loadAdmin();
}

async function deleteUser(username) {
  if (username.toLowerCase() === 'felicitious') return alert('Cannot delete owner');
  if (!confirm('Delete ' + username + ' and all their posts?')) return;
  await api('/api/admin/delete-user', { method: 'POST', body: JSON.stringify({ username }) });
  loadAdmin();
}

if (token) api('/api/me').then(u => { me = u; start(); }).catch(() => localStorage.removeItem('nokno_token'));
