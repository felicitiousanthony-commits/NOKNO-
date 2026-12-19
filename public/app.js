let token = localStorage.getItem('nokno');
let me, ws;
const $ = id => document.getElementById(id);

async function api(p, o={}) {
  const h = {'Content-Type':'application/json'};
  if (token) h.Authorization = 'Bearer '+token;
  const r = await fetch(p, {...o, headers:h});
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}
function b64(f) { return new Promise(r => { if(!f) return r(null); const rd=new FileReader(); rd.onload=()=>r(rd.result); rd.readAsDataURL(f); }); }

async function reg() {
  try {
    const username = $('ru').value.trim();
    const name = $('rn').value.trim();
    const password = $('rp').value;
    if (!username || !password) return alert('Username and password are required');
    const d = await api('/api/register', {method:'POST', body:JSON.stringify({username, name, password})});
    token = d.token; localStorage.setItem('nokno', token); me = d.user; start();
  } catch(e) { alert('Sign up failed: ' + e.message); }
}
async function log() {
  try {
    const d = await api('/api/login', {method:'POST', body:JSON.stringify({username:$('lu').value.trim(), password:$('lp').value})});
    token=d.token; localStorage.setItem('nokno',token); me=d.user; start();
  } catch(e){alert(e.message);}
}
function start() {
  $('auth').style.display='none'; $('main').style.display='block'; $('nav').style.display='flex';
  $('user').innerHTML = me.name+' <button class="ghost" onclick="localStorage.removeItem(\'nokno\');location.reload()">Out</button>';
  if ((me.username||'').toLowerCase()==='felicitious') $('admin-btn').style.display='inline';
  feed(); connect();
}
const AGORA_APP_ID = '077e2d41354a4a7da0cefe0b7daa0c66';
let agoraClient = null;
let localTrack = null;

async function startCall(channelName) {
  const channel = channelName || 'nokno-room';
  const { token, uid } = await api('/api/agora-token?channel=' + encodeURIComponent(channel));
  if (!agoraClient) agoraClient = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
  await agoraClient.join(AGORA_APP_ID, channel, token, uid);
  localTrack = await AgoraRTC.createMicrophoneAndCameraTracks();
  await agoraClient.publish(localTrack);
  const container = document.createElement('div');
  container.id = 'local-player';
  container.style.cssText = 'width:100%;height:200px;background:#000;margin:10px 0;border-radius:12px;';
  $('v-chat').prepend(container);
  localTrack[1].play('local-player');
  alert('Call started');
}

async function endCall() {
  if (localTrack) {
    localTrack[0].close();
    localTrack[1].close();
  }
  if (agoraClient) await agoraClient.leave();
  const player = document.getElementById('local-player');
  if (player) player.remove();
  alert('Call ended');
}

const GORSE_URL = localStorage.getItem('gorse_url') || '';

async function sendFeedback(type, itemId) {
  if (!GORSE_URL || !me) return;
  try {
    await fetch(GORSE_URL + '/api/feedback', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([{
        FeedbackType: type,
        UserId: me.username,
        ItemId: itemId,
        Timestamp: new Date().toISOString()
      }])
    });
  } catch {}
}

async function loadRecommended() {
  if (!GORSE_URL) {
    const url = prompt('Enter your Gorse server URL (example: http://your-server:8088)');
    if (!url) return;
    localStorage.setItem('gorse_url', url);
    location.reload();
    return;
  }
  try {
    const res = await fetch(GORSE_URL + '/api/recommend/' + me.username + '?n=15');
    const items = await res.json();
    $('feed').innerHTML = '<h3>Recommended for you</h3>' + (items.length ? items.map(id => `<div class="card">Post ID: ${id}</div>`).join('') : '<div class="card">No recommendations yet. Interact with posts first.</div>');
  } catch (e) {
    $('feed').innerHTML = '<div class="card">Could not reach Gorse. Check the URL.</div>';
  }
}

async function react(id, reaction) {
  await api('/api/react', { method: 'POST', body: JSON.stringify({ id, reaction }) });
  sendFeedback(reaction, id);
  feed();
}
  document.querySelectorAll('[id^="v-"]').forEach(el=>el.style.display='none');
  $('v-'+v).style.display='block';
  if(v==='home') feed();
  if(v==='stories') stories();
  if(v==='events') events();
  if(v==='market') market();
  if(v==='groups') groups();
  if(v==='alerts') alerts();
  if(v==='profile') profile(me.username);
  if(v==='admin') admin();
}
function connect() {
  const p = location.protocol==='https:'?'wss':'ws';
  ws = new WebSocket(p+'://'+location.host);
  ws.onopen = () => ws.send(JSON.stringify({type:'auth', token}));
  ws.onmessage = e => { const m=JSON.parse(e.data); if(m.type==='dm'){ const d=document.createElement('div'); d.className='card'; d.textContent=m.from+': '+m.text; $('dms').prepend(d); } };
}
async function post() {
  const content=$('post').value.trim();
  const f=$('file').files[0];
  const media=await b64(f);
  const type=f?.type.startsWith('video')?'video':'image';
  await api('/api/post',{method:'POST',body:JSON.stringify({content, media, media_type:type, privacy:$('privacy').value})});
  $('post').value=''; feed();
}
async function feed() {
  const posts=await api('/api/feed');
  $('feed').innerHTML = posts.length ? posts.map(p=>`
    <div class="card">
      <b onclick="profile('${p.author.username}')">${p.author.name}</b> ${p.author.verified?'✓':''}
      <div style="font-size:13px;color:#888">@${p.author.username}</div>
      <p>${p.content||''}</p>
      ${p.media&&p.media_type!=='video'?`<img src="${p.media}" style="max-width:100%;border-radius:8px">`:''}
      ${p.media&&p.media_type==='video'?`<video src="${p.media}" controls style="max-width:100%"></video>`:''}
      <div>
        <button class="ghost" onclick="react('${p.id}','like')">👍</button>
        <button class="ghost" onclick="react('${p.id}','love')">❤️</button>
        <button class="ghost" onclick="react('${p.id}','haha')">😂</button>
        <button class="ghost" onclick="react('${p.id}','wow')">😮</button>
        <button class="ghost" onclick="comment('${p.id}')">💬</button>
        <button class="ghost" onclick="save('${p.id}')">🔖</button>
      </div>
      ${(p.comments||[]).slice(-2).map(c=>`<div style="font-size:14px"><b>${c.by.slice(0,6)}</b> ${c.text}</div>`).join('')}
    </div>
  `).join('') : '<div class="card">No posts yet</div>';
}
async function react(id, reaction){ await api('/api/react',{method:'POST',body:JSON.stringify({id, reaction})}); feed(); }
async function comment(id){ const t=prompt('Comment:'); if(t){ await api('/api/comment',{method:'POST',body:JSON.stringify({id, text:t})}); feed(); } }
async function save(id){ await api('/api/save',{method:'POST',body:JSON.stringify({id})}); alert('Saved'); }
async function story(){ const media=await b64($('sf').files[0]); await api('/api/stories',{method:'POST',body:JSON.stringify({media})}); stories(); }
async function stories(){ const s=await api('/api/stories'); $('stories').innerHTML=s.map(x=>`<div class="card">${x.media?`<img src="${x.media}">`:''}</div>`).join('')||'<div class="card">No stories</div>'; }
async function search(){ const r=await api('/api/search?q='+encodeURIComponent($('q').value)); $('results').innerHTML=r.users.map(u=>`<div class="card" onclick="profile('${u.username}')">${u.name}</div>`).join('')+r.posts.map(p=>`<div class="card">${p.content}</div>`).join(''); }
async function event_(){ await api('/api/events',{method:'POST',body:JSON.stringify({title:$('et').value, datetime:$('ew').value})}); events(); }
async function events(){ const e=await api('/api/events'); $('events').innerHTML=e.map(x=>`<div class="card"><b>${x.title}</b><br>${x.datetime}</div>`).join(''); }
async function list(){ await api('/api/listings',{method:'POST',body:JSON.stringify({title:$('it').value, price:$('ip').value})}); market(); }
async function market(){ const i=await api('/api/listings'); $('items').innerHTML=i.map(x=>`<div class="card"><b>${x.title}</b> ${x.price}</div>`).join(''); }
async function group(){ await api('/api/groups',{method:'POST',body:JSON.stringify({name:$('gn').value})}); groups(); }
async function groups(){ const g=await api('/api/groups'); $('groups').innerHTML=g.map(x=>`<div class="card"><b>${x.name}</b></div>`).join(''); }
function send(){ const to=$('to').value.trim(), text=$('msg').value.trim(); if(!to||!text||!ws)return; ws.send(JSON.stringify({type:'dm', to, text})); $('msg').value=''; }
async function alerts(){ const a=await api('/api/notifications'); $('alerts').innerHTML=a.map(x=>`<div class="card">${x.text}</div>`).join('')||'<div class="card">None</div>'; }
async function profile(u){
  const d=await api('/api/profile?u='+u);
  $('profile').innerHTML=`<div class="card"><h2>${d.user.name} ${d.user.verified?'✓':''}</h2><div>@${d.user.username}</div><div>${d.followers} followers · ${d.following} following</div>${u!==me.username?`<button onclick="follow('${u}')">${d.isFollowing?'Unfollow':'Follow'}</button>`:''}</div>${d.posts.map(p=>`<div class="card">${p.content||''}</div>`).join('')}`;
  show('profile');
}
async function follow(u){ await api('/api/follow',{method:'POST',body:JSON.stringify({username:u})}); profile(u); }
async function admin(){ const u=await api('/api/admin/users'); $('admin').innerHTML=u.map(x=>`<div class="card">${x.name} (@${x.username}) <button onclick="ban('${x.username}')">Ban</button></div>`).join(''); }
async function ban(u){ await api('/api/admin/ban',{method:'POST',body:JSON.stringify({username:u})}); admin(); }
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').then(reg => {
    if ('Notification' in window && Notification.permission !== 'granted') {
      Notification.requestPermission();
    }
  });
}

if (token) api('/api/me').then(u => { me = u; start(); }).catch(() => localStorage.removeItem('nokno'));
