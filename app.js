class NoknoSignaling {
  constructor() {
    const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    this.url = `${protocol}//${location.host}`;
    this.ws = null;
    this.reconnectDelay = 1000;
    this.maxDelay = 30000;
    this.handlers = {};
    this.heartbeat = null;
    this.myId = null;
    this.currentRoom = null;
    this.connect();
  }

  connect() {
    this.ws = new WebSocket(this.url);

    this.ws.onopen = () => {
      this.reconnectDelay = 1000;
      this.emit('status', 'Connected');
      if (this.currentRoom) {
        this.join(this.currentRoom);
      }
      this.startHeartbeat();
    };

    this.ws.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }

      if (msg.type === 'pong') return;
      if (msg.type === 'joined') {
        this.myId = msg.id;
        this.currentRoom = msg.room;
      }
      this.handlers[msg.type]?.(msg);
    };

    this.ws.onclose = () => {
      clearInterval(this.heartbeat);
      this.emit('status', 'Disconnected — reconnecting...');
      setTimeout(() => this.connect(), this.reconnectDelay);
      this.reconnectDelay = Math.min(this.reconnectDelay * 1.5, this.maxDelay);
    };

    this.ws.onerror = () => {
      this.ws.close();
    };
  }

  startHeartbeat() {
    clearInterval(this.heartbeat);
    this.heartbeat = setInterval(() => {
      if (this.ws?.readyState === 1) {
        this.send({ type: 'ping' });
      }
    }, 15000);
  }

  send(msg) {
    if (this.ws?.readyState === 1) {
      this.ws.send(JSON.stringify(msg));
    }
  }

  on(type, handler) {
    this.handlers[type] = handler;
  }

  emit(type, data) {
    this.handlers[type]?.({ type, payload: data });
  }

  join(room) {
    this.currentRoom = room;
    this.send({ type: 'join', room });
  }

  knock(sound = 'knock') {
    this.send({ type: 'knock', payload: { sound, time: Date.now() } });
  }
}

// --- NOKNO Core Integration ---

const signaling = new NoknoSignaling();

const statusEl = document.getElementById('status');
const presenceEl = document.getElementById('presence');
const logEl = document.getElementById('log');
const knockBtn = document.getElementById('knockBtn');
const joinBtn = document.getElementById('joinBtn');
const roomInput = document.getElementById('roomInput');

// Addictive sound layer (layered Web Audio, no external assets)
const audioCtx = new (window.AudioContext || window.webkitAudioContext)();

function createNoiseBuffer() {
  const bufferSize = audioCtx.sampleRate * 0.5;
  const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

const noiseBuffer = createNoiseBuffer();

function playSound(type) {
  const now = audioCtx.currentTime;

  // Master gain for the whole sound
  const master = audioCtx.createGain();
  master.connect(audioCtx.destination);
  master.gain.setValueAtTime(0.7, now);

  // Noise burst for impact
  const noise = audioCtx.createBufferSource();
  noise.buffer = noiseBuffer;
  const noiseGain = audioCtx.createGain();
  const noiseFilter = audioCtx.createBiquadFilter();
  noiseFilter.type = 'bandpass';
  noiseFilter.frequency.value = type === 'bang' ? 200 : type === 'tap' ? 800 : 400;
  noiseFilter.Q.value = 1;
  noise.connect(noiseFilter);
  noiseFilter.connect(noiseGain);
  noiseGain.connect(master);

  noiseGain.gain.setValueAtTime(type === 'bang' ? 0.8 : 0.5, now);
  noiseGain.gain.exponentialRampToValueAtTime(0.01, now + (type === 'bang' ? 0.12 : 0.06));

  // Low body oscillator
  const body = audioCtx.createOscillator();
  body.type = 'sine';
  const bodyGain = audioCtx.createGain();
  body.connect(bodyGain);
  bodyGain.connect(master);

  // Mid click oscillator
  const click = audioCtx.createOscillator();
  click.type = 'triangle';
  const clickGain = audioCtx.createGain();
  click.connect(clickGain);
  clickGain.connect(master);

  if (type === 'knock') {
    body.frequency.setValueAtTime(160, now);
    body.frequency.exponentialRampToValueAtTime(70, now + 0.18);
    bodyGain.gain.setValueAtTime(0.45, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.01, now + 0.22);

    click.frequency.setValueAtTime(420, now);
    click.frequency.exponentialRampToValueAtTime(180, now + 0.08);
    clickGain.gain.setValueAtTime(0.35, now);
    clickGain.gain.exponentialRampToValueAtTime(0.01, now + 0.1);
  } else if (type === 'tap') {
    body.frequency.setValueAtTime(280, now);
    body.frequency.exponentialRampToValueAtTime(140, now + 0.1);
    bodyGain.gain.setValueAtTime(0.25, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.01, now + 0.12);

    click.frequency.setValueAtTime(680, now);
    click.frequency.exponentialRampToValueAtTime(300, now + 0.05);
    clickGain.gain.setValueAtTime(0.4, now);
    clickGain.gain.exponentialRampToValueAtTime(0.01, now + 0.07);
  } else if (type === 'bang') {
    body.frequency.setValueAtTime(90, now);
    body.frequency.exponentialRampToValueAtTime(35, now + 0.35);
    bodyGain.gain.setValueAtTime(0.7, now);
    bodyGain.gain.exponentialRampToValueAtTime(0.01, now + 0.4);

    click.frequency.setValueAtTime(220, now);
    click.frequency.exponentialRampToValueAtTime(80, now + 0.15);
    clickGain.gain.setValueAtTime(0.5, now);
    clickGain.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
  }

  noise.start(now);
  noise.stop(now + 0.5);
  body.start(now);
  body.stop(now + 0.5);
  click.start(now);
  click.stop(now + 0.5);

  // Short satisfying tail on every knock
  setTimeout(() => playRewardTail(), 40);
}

function playRewardTail() {
  const now = audioCtx.currentTime;
  const osc = audioCtx.createOscillator();
  const gain = audioCtx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(520, now);
  osc.frequency.exponentialRampToValueAtTime(780, now + 0.12);
  gain.gain.setValueAtTime(0.12, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
  osc.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start(now);
  osc.stop(now + 0.2);
}

function log(message) {
  const div = document.createElement('div');
  div.textContent = message;
  logEl.prepend(div);
  if (logEl.children.length > 20) logEl.lastChild.remove();
}

signaling.on('status', (msg) => {
  statusEl.textContent = msg.payload;
  knockBtn.disabled = !signaling.myId;
});

signaling.on('joined', (msg) => {
  statusEl.textContent = `Joined room: ${msg.room} (you: ${msg.id})`;
  knockBtn.disabled = false;
  log(`Joined ${msg.room} as ${msg.id}`);
});

signaling.on('presence', (msg) => {
  const users = msg.payload || [];
  presenceEl.textContent = `Users in room: ${users.length}`;
  log(`Presence: ${users.join(', ')}`);
});

signaling.on('knock', (msg) => {
  const sound = msg.payload?.sound || 'knock';
  playSound(sound);
  log(`Knock from ${msg.from} (${sound})`);
  // Visual feedback
  knockBtn.classList.add('received');
  setTimeout(() => knockBtn.classList.remove('received'), 200);
});

joinBtn.addEventListener('click', () => {
  const room = roomInput.value.trim() || 'lobby';
  signaling.join(room);
});

knockBtn.addEventListener('click', () => {
  if (audioCtx.state === 'suspended') audioCtx.resume();
  const sound = document.querySelector('input[name="sound"]:checked').value;
  playSound(sound); // local feedback
  signaling.knock(sound);
  log(`You knocked (${sound})`);
});

// Auto-join lobby on load
roomInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinBtn.click();
});
