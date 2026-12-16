let token = localStorage.getItem('nokno-token');
let me = null;
let ws = null;

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...opts, headers });
  const text = await res.text();
  if (!res.ok) throw new Error(text || 'Request failed');
  return text ? JSON.parse(text) : {};
}

function fileToBase64(file) {
  return new Promise(r => {
    if (!file) return r(null);
    const reader = new FileReader();
    reader.onload = () => r(reader.result);
    reader.readAsDataURL(file);
  });
}

function toggleTheme() {
  document.body.classList.toggle('light');
}

async function register() {
  try {
    const data = await api('/api/register', { method: 'POST', body: JSON.stringify({
      username: document.getElementById('reg-user').value.trim(),
      name: document.getElementById('reg-name').value.trim(),
      password: document.getElementById('reg-pass').value
    })});
    token = data.token; localStorage.setItem('nokno-token', token); me = data.user; showMain();
  } catch (e) { alert(e.message); }
}

async function login() {
  try {
    const data = await api('/api/login', { method: 'POST', body: JSON.stringify({
      username: document.getElementById('login-user').value.trim(),
      password: document.getElementById('login-pass').value
    })});
    token = data.token; localStorage.setItem('nokno-token', token); me = data.user; showMain();
  } catch (e) { alert(e.message); }
}

async function resetPassword() {
  try {
    await api('/api/reset-password', { method: 'POST', body: JSON.stringify({
      username: document.getElementById('reset-user').value.trim(),
      newPassword: document.getElementById('reset-pass').value
    })});
    alert('Password updated');
  } catch (e) { alert(e.message); }
}

function logout() { localStorage.removeItem('nokno-token'); location.reload(); }

function showMain() {
  document.getElementById('auth').style.display = 'none';
  document.getElementById('main').style.display = 'block';
  document.getElementById('user-info').innerHTML = `${me.name} <button onclick="logout()">Log out</button>`;
  if (me.is_admin) document.getElementById('admin-panel').style.display = 'block';
  loadFeed(); loadStories();
  connectWS();
}

function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(proto + '//' + location.host);
  ws.onopen = () => { if (token) ws.send(JSON.stringify({ type: 'auth', token })); };
  ws.onmessage = e => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'dm') {
      const div = document.createElement('div');
      div.textContent = `${msg.from}: ${msg.text}`;
      document.getElementById('dm-messages').prepend(div);
    }
  };
}

async function createPost() {
  const text = document.getElementById('post-text').value.trim();
  const image = await fileToBase64(document.getElementById('post-img').files[0]);
  const video = await fileToBase64(document.getElementById('post-video').files[0]);
  if (!text && !image && !video) return;
  await api('/api/posts', { method: 'POST', body: JSON.stringify({ text, image, video }) });
  document.getElementById('post-text').value = '';
  loadFeed();
}

async function postStory() {
  const text = document.getElementById('story-text').value.trim();
  const image = await fileToBase64(document.getElementById('story-img').files[0]);
  await api('/api/stories', { method: 'POST', body: JSON.stringify({ text, image }) });
  loadStories();
}

async function loadStories() {
  const stories = await api('/api/stories');
  document.getElementById('stories').innerHTML = stories.map(s =>
    `<div class="story"><b>${s.authorName}</b><br>${s.image ? `<img src="${s.image}" width="80">` : ''}<br>${s.text || ''}</div>`
  ).join('') || 'No stories';
}

async function loadFeed() {
  const posts = await api('/api/posts');
  document.getElementById('feed').innerHTML = posts.map(p => `
    <div class="card">
      <strong onclick="loadProfileUser('${p.author}')">${p.authorName}</strong>
      <p>${p.text || ''}</p>
      ${p.image ? `<img src="${p.image}">` : ''}
      ${p.video ? `<video src="${p.video}" controls></video>` : ''}
      <button onclick="follow('${p.author}')">Follow</button>
    </div>
  `).join('');
}

async function follow(username) {
  await api('/api/follow', { method: 'POST', body: JSON.stringify({ username }) });
  alert('Follow toggled');
}

async function loadDMs() {
  const withUser = document.getElementById('dm-with').value.trim();
  const msgs = await api('/api/dms?with=' + encodeURIComponent(withUser));
  document.getElementById('dm-messages').innerHTML = msgs.map(m => `<div>${m.from_user}: ${m.text}</div>`).join('');
}

function sendDM() {
  const to = document.getElementById('dm-with').value.trim();
  const text = document.getElementById('dm-text').value.trim();
  if (!to || !text || !ws) return;
  ws.send(JSON.stringify({ type: 'dm', to, text }));
  document.getElementById('dm-text').value = '';
}

async function loadProfile() {
  const u = document.getElementById('profile-user').value.trim();
  loadProfileUser(u);
}

async function loadProfileUser(u) {
  const data = await api('/api/profile?u=' + encodeURIComponent(u));
  document.getElementById('profile').innerHTML = `<h3>${data.user.name}</h3><p>${data.user.bio || ''}</p>` +
    data.posts.map(p => `<div>${p.text || '(media)'}</div>`).join('');
}

async function doSearch() {
  const q = document.getElementById('search-q').value.trim();
  const res = await api('/api/search?q=' + encodeURIComponent(q));
  document.getElementById('search-results').innerHTML = res.users.map(u => `<div>${u.name} (@${u.username})</div>`).join('') || 'No results';
}

async function loadStats() {
  const s = await api('/api/admin/stats');
  document.getElementById('admin-content').innerHTML = `Users: ${s.users} | Posts: ${s.posts}`;
}

async function loadUsers() {
  const users = await api('/api/admin/users');
  document.getElementById('admin-content').innerHTML = users.map(u =>
    `<div>${u.name} <button onclick="ban('${u.username}')">Ban</button></div>`
  ).join('');
}

async function ban(username) {
  await api('/api/admin/ban', { method: 'POST', body: JSON.stringify({ username }) });
  loadUsers();
}

if (token) api('/api/me').then(u => { me = u; showMain(); }).catch(() => {});
