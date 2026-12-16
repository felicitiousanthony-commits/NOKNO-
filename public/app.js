let token = localStorage.getItem('nokno-token');
let me = null;
let ws = null;
let peerConnection = null;
let localStream = null;
let muted = false;

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...opts, headers });
  const text = await res.text();
  if (!res.ok) throw new Error(text);
  return text ? JSON.parse(text) : {};
}

function fileToBase64(file) {
  return new Promise((resolve) => {
    if (!file) return resolve(null);
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

async function register() {
  const username = document.getElementById('reg-user').value.trim();
  const name = document.getElementById('reg-name').value.trim();
  const password = document.getElementById('reg-pass').value;
  try {
    const data = await api('/api/register', { method: 'POST', body: JSON.stringify({ username, name, password }) });
    token = data.token;
    localStorage.setItem('nokno-token', token);
    me = data.user;
    showMain();
  } catch (e) { alert(e.message || 'Sign up failed'); }
}

async function login() {
  const username = document.getElementById('login-user').value.trim();
  const password = document.getElementById('login-pass').value;
  try {
    const data = await api('/api/login', { method: 'POST', body: JSON.stringify({ username, password }) });
    token = data.token;
    localStorage.setItem('nokno-token', token);
    me = data.user;
    showMain();
  } catch (e) { alert(e.message || 'Login failed'); }
}

async function resetPassword() {
  const username = document.getElementById('reset-user').value.trim();
  const newPassword = document.getElementById('reset-pass').value;
  try {
    await api('/api/reset-password', { method: 'POST', body: JSON.stringify({ username, newPassword }) });
    alert('Password reset. You can now log in.');
  } catch (e) { alert(e.message || 'Reset failed'); }
}

function logout() {
  token = null;
  localStorage.removeItem('nokno-token');
  location.reload();
}

async function showMain() {
  document.getElementById('auth').style.display = 'none';
  document.getElementById('main').style.display = 'block';
  document.getElementById('user-info').innerHTML = `${me.name} <button onclick="logout()">Log out</button>`;
  if (me.is_admin) document.getElementById('admin-panel').style.display = 'block';
  loadFeed();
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

async function loadFeed() {
  const posts = await api('/api/posts');
  document.getElementById('feed').innerHTML = posts.map(p => `
    <div class="card post">
      <strong>${p.authorName}</strong>
      <p>${p.text || ''}</p>
      ${p.image ? `<img src="${p.image}" style="max-width:100%;border-radius:8px">` : ''}
      ${p.video ? `<video src="${p.video}" controls style="max-width:100%;border-radius:8px"></video>` : ''}
      <button onclick="like('${p.id}')">♥ ${p.likes.length}</button>
    </div>
  `).join('');
}

async function like(id) {
  await api(`/api/posts/${id}/like`, { method: 'POST' });
  loadFeed();
}

async function doSearch() {
  const q = document.getElementById('search-q').value.trim();
  const res = await api('/api/search?q=' + encodeURIComponent(q));
  document.getElementById('search-results').innerHTML = `
    <div>Users: ${res.users.map(u => u.name).join(', ') || 'none'}</div>
    <div>Posts: ${res.posts.length}</div>
  `;
}

async function loadStats() {
  const s = await api('/api/admin/stats');
  document.getElementById('admin-content').innerHTML = `Users: ${s.users} | Posts: ${s.posts} | Stories: ${s.stories}`;
}

async function loadAdminUsers() {
  const users = await api('/api/admin/users');
  document.getElementById('admin-content').innerHTML = users.map(u =>
    `<div>${u.name} (@${u.username}) ${u.banned ? '[banned]' : ''} <button onclick="banUser('${u.username}')">Ban</button></div>`
  ).join('');
}

async function banUser(username) {
  await api('/api/admin/ban', { method: 'POST', body: JSON.stringify({ username }) });
  loadAdminUsers();
}

function drawAvatar(canvas, name) {
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#4a5568';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 32px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText((name || '?')[0].toUpperCase(), canvas.width / 2, canvas.height / 2 + 10);
}

async function startCall() {
  const canvas = document.getElementById('local-avatar');
  drawAvatar(canvas, me?.name);
  localStream = canvas.captureStream(15);
  peerConnection = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  localStream.getTracks().forEach(t => peerConnection.addTrack(t, localStream));
  peerConnection.ontrack = e => document.getElementById('remote-video').srcObject = e.streams[0];
  const offer = await peerConnection.createOffer();
  await peerConnection.setLocalDescription(offer);
  alert('Call signaling ready (basic version)');
}

function endCall() {
  if (peerConnection) peerConnection.close();
  if (localStream) localStream.getTracks().forEach(t => t.stop());
  peerConnection = null;
  localStream = null;
  document.getElementById('remote-video').srcObject = null;
}

function toggleMute() {
  muted = !muted;
  if (localStream) localStream.getAudioTracks().forEach(t => t.enabled = !muted);
}

if (token) {
  api('/api/me').then(u => { me = u; showMain(); }).catch(() => {});
}
