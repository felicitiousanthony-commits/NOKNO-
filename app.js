let token = localStorage.getItem('nokno-token');
let me = null;
let ws;
let currentGroup = null;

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
      username: document.getElementById('reg-user').value.trim(),
      name: document.getElementById('reg-name').value.trim(),
      password: document.getElementById('reg-pass').value
    })});
    token = d.token; localStorage.setItem('nokno-token', token); me = d.user; enter();
  } catch (e) { alert(e.message); }
}

async function login() {
  try {
    const d = await api('/api/login', { method: 'POST', body: JSON.stringify({
      username: document.getElementById('login-user').value.trim(),
      password: document.getElementById('login-pass').value
    })});
    token = d.token; localStorage.setItem('nokno-token', token); me = d.user; enter();
  } catch (e) { alert(e.message); }
}

function enter() {
  document.getElementById('auth').style.display = 'none';
  document.getElementById('main').style.display = 'block';
  document.getElementById('user-info').textContent = me.name;
  loadFeed(); loadGroups();
  connect();
}

function connect() {
  const p = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(p + '://' + location.host);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }));
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.type === 'new-post') loadFeed();
    if (m.type === 'group-message') {
      const d = document.createElement('div');
      d.textContent = m.from + ': ' + m.text;
      document.getElementById('groups').prepend(d);
    }
  };
}

async function createPost() {
  const text = document.getElementById('post-text').value.trim();
  const location = document.getElementById('location').value.trim();
  const pollRaw = document.getElementById('poll').value.trim();
  const schedule = parseInt(document.getElementById('schedule').value) || null;
  const file = document.getElementById('media').files[0];
  const media = await toBase64(file);
  let image = null, video = null, audio = null;
  if (file) {
    if (file.type.startsWith('image')) image = media;
    else if (file.type.startsWith('video')) video = media;
    else if (file.type.startsWith('audio')) audio = media;
  }
  const poll = pollRaw ? pollRaw.split(',').map(s => s.trim()) : null;
  await api('/api/posts', { method: 'POST', body: JSON.stringify({ text, image, video, audio, location, poll, scheduled: schedule }) });
  document.getElementById('post-text').value = '';
  loadFeed();
  if (Notification.permission === 'granted') new Notification('Posted!');
}

async function loadFeed() {
  const posts = await api('/api/posts');
  document.getElementById('feed').innerHTML = posts.map(p => `
    <div class="card">
      <strong>${p.authorName}</strong> ${p.location ? '📍' + p.location : ''}
      <p>${p.text || ''}</p>
      ${p.image ? `<img src="${p.image}">` : ''}
      ${p.video ? `<video src="${p.video}" controls></video>` : ''}
      ${p.audio ? `<audio src="${p.audio}" controls></audio>` : ''}
      ${p.poll ? `<div>Poll: ${p.poll.join(' | ')}</div>` : ''}
      <button onclick="react('${p.id}','❤️')">❤️</button>
      <button onclick="react('${p.id}','😂')">😂</button>
      <button onclick="repost('${p.id}')">Repost</button>
    </div>
  `).join('');
}

async function react(id, emoji) {
  await api('/api/react', { method: 'POST', body: JSON.stringify({ id, emoji }) });
  loadFeed();
}

async function repost(id) {
  const text = prompt('Add a comment?') || '';
  await api('/api/repost', { method: 'POST', body: JSON.stringify({ id, text }) });
  loadFeed();
}

async function doSearch() {
  const q = document.getElementById('search').value.trim();
  const r = await api('/api/search?q=' + encodeURIComponent(q));
  document.getElementById('search-results').innerHTML =
    r.users.map(u => `<div>User: ${u.name}</div>`).join('') +
    r.posts.map(p => `<div>Post: ${p.text}</div>`).join('');
}

async function createGroup() {
  const name = document.getElementById('group-name').value.trim();
  const members = document.getElementById('group-members').value.split(',').map(s => s.trim()).filter(Boolean);
  const g = await api('/api/groups', { method: 'POST', body: JSON.stringify({ name, members }) });
  currentGroup = g.id;
  loadGroups();
}

async function loadGroups() {
  const groups = await api('/api/groups');
  document.getElementById('groups').innerHTML = groups.map(g => `<button onclick="currentGroup='${g.id}'">${g.name}</button>`).join(' ');
}

function sendGroup() {
  const text = document.getElementById('group-msg').value.trim();
  if (!currentGroup || !text || !ws) return;
  ws.send(JSON.stringify({ type: 'group-message', group: currentGroup, text }));
  document.getElementById('group-msg').value = '';
}

function enableNotifs() {
  Notification.requestPermission();
}

if (token) api('/api/me').then(u => { me = u; enter(); }).catch(() => {});
