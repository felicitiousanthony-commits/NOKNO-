let token = localStorage.getItem('nokno_token');
let currentUser = null;
let socket = null;

const $ = id => document.getElementById(id);

async function api(endpoint, options = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(endpoint, { ...options, headers });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

function toBase64(file) {
  return new Promise(resolve => {
    if (!file) return resolve(null);
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
}

async function register() {
  try {
    const data = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        username: $('reg-username').value.trim(),
        name: $('reg-name').value.trim(),
        email: $('reg-email').value.trim(),
        password: $('reg-password').value
      })
    });
    token = data.token;
    localStorage.setItem('nokno_token', token);
    currentUser = data.user;
    initApp();
  } catch (err) { alert(err.message); }
}

async function login() {
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        username: $('login-username').value.trim(),
        password: $('login-password').value
      })
    });
    token = data.token;
    localStorage.setItem('nokno_token', token);
    currentUser = data.user;
    initApp();
  } catch (err) { alert(err.message); }
}

function initApp() {
  $('auth').style.display = 'none';
  $('app').style.display = 'block';
  $('header-actions').innerHTML = `${currentUser.name} <button class="secondary" onclick="logout()">Log out</button>`;
  if (currentUser.username.toLowerCase() === 'felicitious') {
    $('admin-btn').style.display = 'inline-block';
  }
  loadFeed();
  connectSocket();
}

function logout() {
  localStorage.removeItem('nokno_token');
  location.reload();
}

function show(view) {
  document.querySelectorAll('[id^="view-"]').forEach(el => el.style.display = 'none');
  $(`view-${view}`).style.display = 'block';
  if (view === 'feed') loadFeed();
  if (view === 'stories') loadStories();
  if (view === 'events') loadEvents();
  if (view === 'market') loadListings();
  if (view === 'groups') loadGroups();
  if (view === 'notifications') loadNotifications();
  if (view === 'profile') loadProfile(currentUser.username);
}

function connectSocket() {
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  socket = new WebSocket(`${protocol}//${location.host}`);
  socket.onopen = () => socket.send(JSON.stringify({ type: 'auth', token }));
  socket.onmessage = event => {
    const msg = JSON.parse(event.data);
    if (msg.type === 'message') {
      const div = document.createElement('div');
      div.className = 'card';
      div.textContent = `${msg.from}: ${msg.content}`;
      $('messages').prepend(div);
    }
  };
}

async function createPost() {
  const content = $('composer').value.trim();
  const file = $('composer-media').files[0];
  const media_url = await toBase64(file);
  const media_type = file?.type.startsWith('video') ? 'video' : 'image';
  await api('/api/posts', { method: 'POST', body: JSON.stringify({ content, media_url, media_type }) });
  $('composer').value = '';
  loadFeed();
}

async function loadFeed() {
  const posts = await api('/api/feed');
  $('feed').innerHTML = posts.map(post => `
    <div class="card">
      <div>
        <strong onclick="loadProfile('${post.author.username}')">${post.author.name}</strong>
        ${post.author.verified ? '<span class="verified">✓</span>' : ''}
        <div class="muted">@${post.author.username}</div>
      </div>
      <p>${post.content || ''}</p>
      ${post.media_url && post.media_type !== 'video' ? `<img src="${post.media_url}">` : ''}
      ${post.media_url && post.media_type === 'video' ? `<video src="${post.media_url}" controls></video>` : ''}
      <div>
        <button class="secondary" onclick="likePost('${post.id}')">♥ ${post.likes.length}</button>
        <button class="secondary" onclick="commentOnPost('${post.id}')">Comment</button>
        <button class="secondary" onclick="bookmarkPost('${post.id}')">Save</button>
      </div>
      ${(post.comments || []).map(c => `<div class="muted"><b>${c.author_id.slice(0,6)}</b> ${c.content}</div>`).join('')}
    </div>
  `).join('');
}

async function likePost(id) {
  await api('/api/posts/like', { method: 'POST', body: JSON.stringify({ id }) });
  loadFeed();
}

async function commentOnPost(id) {
  const content = prompt('Write a comment:');
  if (!content) return;
  await api('/api/posts/comment', { method: 'POST', body: JSON.stringify({ id, content }) });
  loadFeed();
}

async function bookmarkPost(id) {
  await api('/api/bookmarks', { method: 'POST', body: JSON.stringify({ id }) });
  alert('Saved');
}

async function createStory() {
  const media_url = await toBase64($('story-media').files[0]);
  await api('/api/stories', { method: 'POST', body: JSON.stringify({ media_url }) });
  loadStories();
}

async function loadStories() {
  const stories = await api('/api/stories');
  $('stories').innerHTML = stories.map(s => `
    <div class="card">
      <b>${s.author?.name || 'User'}</b>
      ${s.media_url ? `<img src="${s.media_url}">` : ''}
    </div>
  `).join('') || '<div class="card">No stories</div>';
}

async function search() {
  const q = $('search').value.trim();
  const results = await api(`/api/search?q=${encodeURIComponent(q)}`);
  $('search-results').innerHTML = `
    <h3>People</h3>
    ${results.users.map(u => `<div class="card" onclick="loadProfile('${u.username}')">${u.name} @${u.username} ${u.verified ? '✓' : ''}</div>`).join('')}
    <h3>Posts</h3>
    ${results.posts.map(p => `<div class="card">${p.content}</div>`).join('')}
  `;
}

async function createEvent() {
  await api('/api/events', { method: 'POST', body: JSON.stringify({
    title: $('event-title').value,
    start_time: $('event-time').value,
    location: $('event-location').value,
    description: $('event-desc').value
  })});
  loadEvents();
}

async function loadEvents() {
  const events = await api('/api/events');
  $('events').innerHTML = events.map(e => `<div class="card"><b>${e.title}</b><br>${e.start_time} · ${e.location}<br>${e.description}</div>`).join('');
}

async function createListing() {
  const image_url = await toBase64($('item-image').files[0]);
  await api('/api/listings', { method: 'POST', body: JSON.stringify({
    title: $('item-title').value,
    price: $('item-price').value,
    description: $('item-desc').value,
    image_url
  })});
  loadListings();
}

async function loadListings() {
  const items = await api('/api/listings');
  $('listings').innerHTML = items.map(i => `<div class="card"><b>${i.title}</b> — ${i.price}<br>${i.image_url ? `<img src="${i.image_url}">` : ''}<br>${i.description}</div>`).join('');
}

async function createGroup() {
  await api('/api/groups', { method: 'POST', body: JSON.stringify({
    name: $('group-name').value,
    description: $('group-desc').value
  })});
  loadGroups();
}

async function loadGroups() {
  const groups = await api('/api/groups');
  $('groups').innerHTML = groups.map(g => `<div class="card"><b>${g.name}</b><br>${g.description}</div>`).join('');
}

function sendMessage() {
  const to = $('msg-to').value.trim();
  const content = $('msg-content').value.trim();
  if (!to || !content || !socket) return;
  socket.send(JSON.stringify({ type: 'message', to, content }));
  $('msg-content').value = '';
}

async function loadNotifications() {
  const notes = await api('/api/notifications');
  $('notifications').innerHTML = notes.map(n => `<div class="card">${n.actor?.name || 'Someone'} ${n.message}</div>`).join('') || '<div class="card">No notifications</div>';
}

async function loadProfile(username) {
  const data = await api(`/api/profile?username=${encodeURIComponent(username)}`);
  $('profile').innerHTML = `
    <div class="card">
      <h2>${data.user.name} ${data.user.verified ? '<span class="verified">✓</span>' : ''}</h2>
      <div class="muted">@${data.user.username}</div>
      <p>${data.user.bio || 'No bio'}</p>
      <div>${data.followers} followers · ${data.following} following</div>
      ${username !== currentUser.username ? `<button onclick="toggleFollow('${username}')">${data.isFollowing ? 'Unfollow' : 'Follow'}</button>` : ''}
    </div>
    ${data.posts.map(p => `<div class="card">${p.content || ''}</div>`).join('')}
  `;
  show('profile');
}

async function loadAdminUsers() {
  const users = await api('/api/admin/users');
  $('admin-users').innerHTML = users.map(u => `
    <div class="card">
      ${u.name} (@${u.username}) ${u.banned ? '[BANNED]' : ''} — ${u.role}
      <button onclick="banUser('${u.username}')">Ban</button>
      <button onclick="unbanUser('${u.username}')">Unban</button>
    </div>
  `).join('');
}

async function banUser(username) {
  await api('/api/admin/ban', { method: 'POST', body: JSON.stringify({ username }) });
  loadAdminUsers();
}

async function unbanUser(username) {
  await api('/api/admin/unban', { method: 'POST', body: JSON.stringify({ username }) });
  loadAdminUsers();
}

async function toggleFollow(username) {
  await api('/api/follow', { method: 'POST', body: JSON.stringify({ username }) });
  loadProfile(username);
}

if (token) {
  api('/api/me').then(user => { currentUser = user; initApp(); }).catch(() => localStorage.removeItem('nokno_token'));
}
