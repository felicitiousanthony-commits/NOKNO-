let token = localStorage.getItem('nokno-token');
let me = null;

async function api(path, opts = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(path, { ...opts, headers });
  if (!res.ok) throw new Error(await res.text());
  return res.json();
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

async function showMain() {
  document.getElementById('auth').style.display = 'none';
  document.getElementById('main').style.display = 'block';
  document.getElementById('user-info').innerHTML = `${me.name} <button onclick="logout()">Log out</button>`;
  loadFeed();
}

async function createPost() {
  const text = document.getElementById('post-text').value.trim();
  if (!text) return;
  await api('/api/posts', { method: 'POST', body: JSON.stringify({ text }) });
  document.getElementById('post-text').value = '';
  loadFeed();
}

async function loadFeed() {
  const posts = await api('/api/posts');
  const feed = document.getElementById('feed');
  feed.innerHTML = posts.map(p => `
    <div class="card post">
      <strong>${p.authorName}</strong>
      <p>${p.text}</p>
      <div class="actions">
        <button onclick="like('${p.id}')">♥ ${p.likes.length}</button>
        <button onclick="comment('${p.id}')">💬 ${p.comments.length}</button>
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

if (token) {
  api('/api/me').then(u => { me = u; showMain(); }).catch(() => {});
}
