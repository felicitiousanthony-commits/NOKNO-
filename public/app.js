let token = localStorage.getItem('nokno-token');
let me = null;
let ws = null;

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...opts, headers });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

function fileToBase64(file) {
  return new Promise((resolve) => {
    if (!file) return resolve(null);
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

function connectWS() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${protocol}//${location.host}`);
  ws.onopen = () => {
    if (token) ws.send(JSON.stringify({ type: 'auth', token }));
    setInterval(() => {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'ping' }));
    }, 15000);
    setupTyping();
  };
  ws.onmessage = async (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'chat') {
      const div = document.createElement('div');
      div.innerHTML = `<b>${msg.name}</b>: ${msg.text}`;
      document.getElementById('chat-messages').prepend(div);
    }
    if (msg.type === 'dm') {
      const div = document.createElement('div');
      div.innerHTML = `<b>${msg.from} → ${msg.to}</b>: ${msg.text}`;
      document.getElementById('dm-messages').prepend(div);
    }
    if (msg.type === 'typing') {
      document.getElementById('typing-indicator').textContent = msg.typing ? `${msg.from} is typing...` : '';
    }
    if (msg.type === 'offer' && msg.from !== me?.username) {
      peerConnection = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
      const canvas = document.getElementById('local-avatar');
      drawAvatar(canvas, me?.name || 'You');
      localStream = canvas.captureStream(15);
      localStream.getTracks().forEach(track => peerConnection.addTrack(track, localStream));
      peerConnection.ontrack = (ev) => {
        document.getElementById('remote-video').srcObject = ev.streams[0];
      };
      peerConnection.onicecandidate = (ev) => {
        if (ev.candidate) ws.send(JSON.stringify({ type: 'ice', to: msg.from, candidate: ev.candidate }));
      };
      await peerConnection.setRemoteDescription(new RTCSessionDescription(msg.offer));
      const answer = await peerConnection.createAnswer();
      await peerConnection.setLocalDescription(answer);
      ws.send(JSON.stringify({ type: 'answer', to: msg.from, answer }));
    }
    if (msg.type === 'answer' && peerConnection) {
      await peerConnection.setRemoteDescription(new RTCSessionDescription(msg.answer));
    }
    if (msg.type === 'ice' && peerConnection && msg.candidate) {
      try { await peerConnection.addIceCandidate(new RTCIceCandidate(msg.candidate)); } catch {}
    }
  };
  ws.onclose = () => setTimeout(connectWS, 2000);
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
  } catch (e) { alert('Sign up failed'); }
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
  } catch (e) { alert('Login failed'); }
}

function logout() {
  token = null;
  localStorage.removeItem('nokno-token');
  location.reload();
}

async function doSearch() {
  const q = document.getElementById('search-q').value.trim();
  if (!q) return;
  const res = await api('/api/search?q=' + encodeURIComponent(q));
  const el = document.getElementById('search-results');
  el.innerHTML = `
    <h4>Users</h4>
    ${res.users.map(u => `<div>${u.name} (@${u.username})</div>`).join('') || '<div>None</div>'}
    <h4>Posts</h4>
    ${res.posts.map(p => `<div><b>${p.authorName}</b>: ${p.text || '(media)'}</div>`).join('') || '<div>None</div>'}
  `;
}

async function loadNotifications() {
  const notes = await api('/api/notifications');
  const unread = notes.filter(n => !n.read).length;
  document.getElementById('notif-count').textContent = unread ? `(${unread})` : '';
  document.getElementById('notifications').innerHTML = notes.slice(0, 10).map(n =>
    `<div>${n.text} <small>${new Date(n.created).toLocaleTimeString()}</small></div>`
  ).join('') || '<div>No notifications</div>';
  if (unread) await api('/api/notifications/read', { method: 'POST' });
}

async function showMain() {
  document.getElementById('auth').style.display = 'none';
  document.getElementById('main').style.display = 'block';
  document.getElementById('user-info').innerHTML = `${me.name} <button onclick="logout()">Log out</button>`;
  if (me.username === 'admin' || me.username === 'felicitious') {
    document.getElementById('admin-panel').style.display = 'block';
  }
  loadFeed();
  loadStories();
  loadNotifications();
  connectWS();
}

async function loadAdminUsers() {
  const users = await api('/api/admin/users');
  document.getElementById('admin-users').innerHTML = users.map(u =>
    `<div>${u.name} (@${u.username}) <button onclick="deleteUser('${u.username}')">Delete</button></div>`
  ).join('');
}

async function deleteUser(username) {
  if (!confirm('Delete ' + username + '?')) return;
  await api('/api/admin/delete-user', { method: 'POST', body: JSON.stringify({ username }) });
  loadAdminUsers();
  loadFeed();
}

async function createPost() {
  const text = document.getElementById('post-text').value.trim();
  const imgFile = document.getElementById('post-img').files[0];
  const vidFile = document.getElementById('post-video').files[0];
  const image = await fileToBase64(imgFile);
  const video = await fileToBase64(vidFile);
  if (!text && !image && !video) return;
  await api('/api/posts', { method: 'POST', body: JSON.stringify({ text, image, video }) });
  document.getElementById('post-text').value = '';
  document.getElementById('post-img').value = '';
  document.getElementById('post-video').value = '';
  loadFeed();
  loadNotifications();
}

async function postStory() {
  const text = document.getElementById('story-text').value.trim();
  const file = document.getElementById('story-img').files[0];
  const image = await fileToBase64(file);
  if (!text && !image) return;
  await api('/api/stories', { method: 'POST', body: JSON.stringify({ text, image }) });
  document.getElementById('story-text').value = '';
  document.getElementById('story-img').value = '';
  loadStories();
}

async function loadStories() {
  const stories = await api('/api/stories');
  const el = document.getElementById('stories');
  el.innerHTML = stories.slice(0, 10).map(s => `
    <div class="story">
      <strong>${s.authorName}</strong>
      ${s.image ? `<img src="${s.image}" style="max-width:100px;border-radius:8px">` : ''}
      <div>${s.text || ''}</div>
    </div>
  `).join('') || '<div>No stories yet</div>';
}

async function loadFeed() {
  const posts = await api('/api/posts');
  const feed = document.getElementById('feed');
  feed.innerHTML = posts.map(p => `
    <div class="card post">
      <strong>${p.authorName}</strong>
      <p>${p.text || ''}</p>
      ${p.image ? `<img src="${p.image}" style="max-width:100%;border-radius:8px;margin:0.5rem 0">` : ''}
      ${p.video ? `<video src="${p.video}" controls style="max-width:100%;border-radius:8px;margin:0.5rem 0"></video>` : ''}
      <div class="actions">
        <button onclick="like('${p.id}')">♥ ${p.likes.length}</button>
        <button onclick="comment('${p.id}')">💬 ${p.comments.length}</button>
        <button onclick="follow('${p.author}')">Follow</button>
      </div>
      <div class="comments">
        ${p.comments.map(c => `<div><b>${c.author}</b>: ${c.text}</div>`).join('')}
      </div>
    </div>
  `).join('');
}

async function like(id) {
  await api(`/api/posts/${id}/like`, { method: 'POST' });
  loadFeed();
}

async function comment(id) {
  const text = prompt('Comment:');
  if (!text) return;
  await api(`/api/posts/${id}/comment`, { method: 'POST', body: JSON.stringify({ text }) });
  loadFeed();
}

async function follow(username) {
  await api('/api/follow', { method: 'POST', body: JSON.stringify({ username }) });
  alert('Follow toggled');
}

function sendChat() {
  const input = document.getElementById('chat-input');
  const text = input.value.trim();
  if (!text || !ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: 'chat', text }));
  input.value = '';
}

let peerConnection = null;
let localStream = null;

function drawAvatar(canvas, name) {
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#333';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(name ? name[0].toUpperCase() : '?', canvas.width / 2, canvas.height / 2 + 8);
}

function sendDM() {
  const to = document.getElementById('dm-to').value.trim();
  const text = document.getElementById('dm-text').value.trim();
  if (!to || !text || !ws || ws.readyState !== 1) return;
  ws.send(JSON.stringify({ type: 'dm', to, text }));
  document.getElementById('dm-text').value = '';
  ws.send(JSON.stringify({ type: 'typing', to, typing: false }));
}

function setupTyping() {
  const input = document.getElementById('dm-text');
  let timeout;
  input.addEventListener('input', () => {
    const to = document.getElementById('dm-to').value.trim();
    if (!to || !ws) return;
    ws.send(JSON.stringify({ type: 'typing', to, typing: true }));
    clearTimeout(timeout);
    timeout = setTimeout(() => {
      ws.send(JSON.stringify({ type: 'typing', to, typing: false }));
    }, 1000);
  });
}

async function startCall() {
  const to = document.getElementById('call-to').value.trim();
  if (!to || !ws) return alert('Enter a username');

  // Forced avatar instead of real camera
  const canvas = document.getElementById('local-avatar');
  drawAvatar(canvas, me?.name || 'You');
  localStream = canvas.captureStream(15);

  peerConnection = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  localStream.getTracks().forEach(track => peerConnection.addTrack(track, localStream));

  peerConnection.ontrack = (e) => {
    document.getElementById('remote-video').srcObject = e.streams[0];
  };

  peerConnection.onicecandidate = (e) => {
    if (e.candidate) {
      ws.send(JSON.stringify({ type: 'ice', to, candidate: e.candidate }));
    }
  };

  const offer = await peerConnection.createOffer();
  await peerConnection.setLocalDescription(offer);
  ws.send(JSON.stringify({ type: 'offer', to, offer }));
}

function endCall() {
  if (peerConnection) {
    peerConnection.close();
    peerConnection = null;
  }
  if (localStream) {
    localStream.getTracks().forEach(t => t.stop());
    localStream = null;
  }
  document.getElementById('remote-video').srcObject = null;
}

// Update WebSocket message handler
const originalOnMessage = ws ? ws.onmessage : null;

if (token) {
  api('/api/me').then(u => { me = u; showMain(); }).catch(() => {});
}
