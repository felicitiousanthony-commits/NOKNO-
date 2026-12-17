let token = localStorage.getItem('nokno-token');
let me = null;
let ws;

async function api(path, opts = {}) {
  document.getElementById('loading').style.display = 'block';
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...opts, headers });
  document.getElementById('loading').style.display = 'none';
  const text = await res.text();
  if (!res.ok) throw new Error(text || 'Error');
  return text ? JSON.parse(text) : {};
}

function toBase64(file) {
  return new Promise(r => {
    if (!file) return r(null);
    const reader = new FileReader();
    reader.onload = () => r(reader.result);
    reader.readAsDataURL(file);
  });
}

async function register() {
  try {
    const data = await api('/api/register', { method: 'POST', body: JSON.stringify({
      username: document.getElementById('reg-user').value.trim(),
      name: document.getElementById('reg-name').value.trim(),
      password: document.getElementById('reg-pass').value
    })});
    token = data.token; localStorage.setItem('nokno-token', token); me = data.user; enter();
  } catch (e) { alert(e.message); }
}

async function login() {
  try {
    const data = await api('/api/login', { method: 'POST', body: JSON.stringify({
      username: document.getElementById('login-user').value.trim(),
      password: document.getElementById('login-pass').value
    })});
    token = data.token; localStorage.setItem('nokno-token', token); me = data.user; enter();
  } catch (e) { alert(e.message); }
}

function enter() {
  document.getElementById('auth').style.display = 'none';
  document.getElementById('main').style.display = 'block';
  document.getElementById('user-info').innerHTML = me.name + ' <button onclick="logout()">Out</button>';
  if (me.is_admin) document.getElementById('admin').style.display = 'block';
  loadFeed(); loadStories(); loadConversations(); loadNotifications();
  connect();
}

function logout() { localStorage.removeItem('nokno-token'); location.reload(); }

function connect() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }));
  ws.onmessage = e => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'new-post') loadFeed();
    if (msg.type === 'dm') {
      const d = document.createElement('div');
      d.textContent = `${msg.from}: ${msg.text}`;
      dm-thread.prepend(d);
    }
    if (msg.type === 'like-update') loadFeed();
  };
}

async function createPost() {
  const text = document.getElementById('post-text').value.trim();
  const file = document.getElementById('post-file').files[0];
  const media = await toBase64(file);
  const isVideo = file && file.type.startsWith('video');
  await api('/api/posts', { method: 'POST', body: JSON.stringify({
    text, image: isVideo ? null : media, video: isVideo ? media : null
  })});
  document.getElementById('post-text').value = '';
  loadFeed();
}

async function loadFeed() {
  const posts = await api('/api/posts');
  document.getElementById('feed').innerHTML = posts.map(p => `
    <div class="card">
      ${p.authorAvatar ? `<img class="avatar" src="${p.authorAvatar}">` : ''}
      <strong>${p.authorName}</strong>
      <p>${p.text || ''}</p>
      ${p.image ? `<img src="${p.image}">` : ''}
      ${p.video ? `<video src="${p.video}" controls></video>` : ''}
      <button onclick="like('${p.id}')">♥ ${p.likes.length}</button>
      <button onclick="comment('${p.id}')">Comment</button>
      ${p.author === me.username ? `<button onclick="delPost('${p.id}')">Delete</button>` : ''}
      <div>${(p.comments||[]).map(c => `<small>${c.author}: ${c.text}</small>`).join('<br>')}</div>
    </div>
  `).join('');
}

async function like(id) { await api(`/api/posts/${id}/like`, { method: 'POST' }); loadFeed(); }
async function comment(id) {
  const text = prompt('Comment:');
  if (text) { await api(`/api/posts/${id}/comment`, { method: 'POST', body: JSON.stringify({ text }) }); loadFeed(); }
}
async function delPost(id) { await api('/api/posts/delete', { method: 'POST', body: JSON.stringify({ id }) }); loadFeed(); }

async function addStory() {
  const image = await toBase64(document.getElementById('story-file').files[0]);
  await api('/api/stories', { method: 'POST', body: JSON.stringify({ image }) });
  loadStories();
}
async function loadStories() {
  const s = await api('/api/stories');
  document.getElementById('stories').innerHTML = s.map(st => `<div onclick="alert('${(st.text||'Story').replace(/'/g,"")}')"><b>${st.authorName}</b></div>`).join(' ') || 'No stories';
}

async function loadConversations() {
  const c = await api('/api/conversations');
  document.getElementById('conversations').innerHTML = c.map(x => `<button onclick="openDM('${x.other}')">${x.other}</button>`).join(' ');
}
function openDM(user) { document.getElementById('dm-user').value = user; loadThread(); }
async function loadThread() {
  const msgs = await api('/api/dms?with=' + document.getElementById('dm-user').value);
  document.getElementById('dm-thread').innerHTML = msgs.map(m => `<div>${m.from_user}: ${m.text}</div>`).join('');
}
function sendDM() {
  const to = document.getElementById('dm-user').value.trim(), text = document.getElementById('dm-text').value.trim();
  if (!to || !text || !ws) return;
  ws.send(JSON.stringify({ type: 'dm', to, text }));
  document.getElementById('dm-text').value = '';
}

async function loadNotifications() {
  const n = await api('/api/notifications');
  document.getElementById('notifications').innerHTML = n.map(x => `<div>${x.text}</div>`).join('') || 'None';
}

async function loadAdmin() {
  const users = await api('/api/admin/users');
  document.getElementById('admin-list').innerHTML = users.map(u => `<div>${u.name} <button onclick="report('${u.username}')">Report</button></div>`).join('');
}

async function report(target) {
  const reason = prompt('Reason?');
  await api('/api/report', { method: 'POST', body: JSON.stringify({ target, reason }) });
  alert('Reported');
}

async function exportData() {
  const data = await api('/api/export');
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'nokno-data.json';
  a.click();
}

if (token) api('/api/me').then(u => { me = u; enter(); }).catch(() => {});
