let token = localStorage.getItem('nokno-token');
let me = null;
let ws;
let currentGroup = null;
let mediaRecorder, audioChunks = [];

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
  if (me.is_admin) document.getElementById('admin').style.display = 'block';
  loadFeed();
  connect();
}

function connect() {
  const p = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(p + '://' + location.host);
  ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }));
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.type === 'new-post') loadFeed();
    if (m.type === 'group-message' && m.group === currentGroup) {
      const d = document.createElement('div');
      d.textContent = m.from + ': ' + m.text;
      document.getElementById('group-msgs').prepend(d);
    }
  };
}

async function recordVoice() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  mediaRecorder = new MediaRecorder(stream);
  audioChunks = [];
  mediaRecorder.ondataavailable = e => audioChunks.push(e.data);
  mediaRecorder.onstop = async () => {
    const blob = new Blob(audioChunks, { type: 'audio/webm' });
    const reader = new FileReader();
    reader.onload = async () => {
      await api('/api/posts', { method: 'POST', body: JSON.stringify({ text: 'Voice message', audio: reader.result }) });
      loadFeed();
    };
    reader.readAsDataURL(blob);
  };
  mediaRecorder.start();
  setTimeout(() => mediaRecorder.stop(), 5000);
  alert('Recording 5 seconds...');
}

async function createPost() {
  const text = document.getElementById('post-text').value.trim();
  const location = document.getElementById('location').value.trim();
  const poll = document.getElementById('poll').value.trim();
  const draft = document.getElementById('draft').checked;
  const file = document.getElementById('media').files[0];
  const media = await toBase64(file);
  let image = null, video = null, audio = null;
  if (file) {
    if (file.type.startsWith('image')) image = media;
    else if (file.type.startsWith('video')) video = media;
    else audio = media;
  }
  await api('/api/posts', { method: 'POST', body: JSON.stringify({
    text, image, video, audio, location, poll: poll ? poll.split(',').map(s => s.trim()) : null, draft
  })});
  document.getElementById('post-text').value = '';
  loadFeed();
}

async function loadFeed() {
  const posts = await api('/api/posts');
  document.getElementById('feed').innerHTML = posts.map(p => `
    <div class="card">
      <strong>${p.authorName}</strong> ${p.location ? '📍'+p.location : ''}
      <p>${p.text || ''}</p>
      ${p.image ? `<img src="${p.image}">` : ''}
      ${p.video ? `<video src="${p.video}" controls></video>` : ''}
      ${p.audio ? `<audio src="${p.audio}" controls></audio>` : ''}
      ${p.poll ? p.poll.map((opt,i) => `<button onclick="vote('${p.id}','${opt}')">${opt}</button>`).join('') : ''}
    </div>
  `).join('');
}

async function vote(id, option) {
  await api('/api/vote', { method: 'POST', body: JSON.stringify({ id, option }) });
  alert('Voted');
}

async function loadDrafts() {
  const d = await api('/api/drafts');
  document.getElementById('drafts').innerHTML = d.map(x => `<div>${x.text}</div>`).join('') || 'None';
}

async function loadActivity() {
  const a = await api('/api/activity');
  document.getElementById('activity').innerHTML = a.map(x => `<div>${x.action} ${x.detail}</div>`).join('') || 'None';
}

async function createGroup() {
  const name = document.getElementById('g-name').value.trim();
  const members = document.getElementById('g-members').value.split(',').map(s => s.trim()).filter(Boolean);
  const g = await api('/api/groups', { method: 'POST', body: JSON.stringify({ name, members }) });
  currentGroup = g.id;
  loadGroups();
}

async function loadGroups() {
  const groups = await api('/api/groups');
  document.getElementById('groups').innerHTML = groups.map(g => `<button onclick="openGroup('${g.id}')">${g.name} (${g.members.length})</button>`).join(' ');
}

async function openGroup(id) {
  currentGroup = id;
  const msgs = await api('/api/group-messages?id=' + id);
  document.getElementById('group-msgs').innerHTML = msgs.map(m => `<div>${m.from_user}: ${m.text}</div>`).join('');
}

function sendGroup() {
  const text = document.getElementById('g-msg').value.trim();
  if (!currentGroup || !text || !ws) return;
  ws.send(JSON.stringify({ type: 'group-message', group: currentGroup, text }));
  document.getElementById('g-msg').value = '';
}

async function loadAnalytics() {
  const a = await api('/api/admin/analytics');
  document.getElementById('analytics').innerHTML = `Users: ${a.users} | Posts: ${a.posts} | Groups: ${a.groups}`;
}

if (token) api('/api/me').then(u => { me = u; enter(); }).catch(() => {});
