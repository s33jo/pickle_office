/* ==========================================================================
   합동 비서실 · Pickle Joint Office — app.js
   - 순수 ES Module (빌드 도구 없음)
   - Firebase Realtime Database(Web v10 modular SDK, CDN) 연동
   - Firebase 설정이 없으면 localStorage 기반 '로컬 데모 모드'로 동작
   ========================================================================== */

const FIREBASE_VERSION = '10.14.1';
const FIREBASE_CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
const DEFAULT_ROOM = 'office';
const HEARTBEAT_MS = 30_000;
const PRESENCE_STALE_MS = 150_000;
const MAX_NOTE_LENGTH = 1000;

const LS = {
  profile: 'pickle-office:profile:v1',
  firebaseConfig: 'pickle-office:firebase-config:v1',
  clientId: 'pickle-office:client-id:v1',
  lastRoom: 'pickle-office:last-room:v1',
  demoPrefix: 'pickle-office:demo:v1:',
};

/* --------------------------------------------------------------------------
   상수 메타
   -------------------------------------------------------------------------- */
const STATUS_META = {
  idle: { label: '대기중' },
  working: { label: '작업중' },
  resting: { label: '휴식' },
};

const TASK_STATUS = {
  requested: { label: '요청됨', cls: 'task-requested', selectCls: 'status-requested' },
  in_progress: { label: '진행중', cls: 'task-in-progress', selectCls: 'status-in_progress' },
  done: { label: '완료', cls: 'task-done', selectCls: 'status-done' },
};

const PRIORITY = {
  urgent: { label: '긴급', weight: 0 },
  normal: { label: '보통', weight: 1 },
  low: { label: '여유', weight: 2 },
};

const NOTE_KIND = {
  memo: { label: '메모' },
  notice: { label: '공지' },
  brief: { label: '브리핑' },
};

const MODE_META = {
  demo: { label: '로컬 데모 모드', cls: 'mode-demo' },
  'demo-fallback': { label: '데모 모드 · DB 연결 실패', cls: 'mode-error' },
  'firebase-connecting': { label: '실시간 연결 중…', cls: 'mode-connecting' },
  'firebase-connected': { label: '실시간 연결됨', cls: 'mode-online' },
  'firebase-disconnected': { label: '연결 대기 중…', cls: 'mode-offline' },
};

/* --------------------------------------------------------------------------
   작은 유틸
   -------------------------------------------------------------------------- */
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const memoryFallback = new Map();

const storage = {
  get(key) {
    try {
      const value = window.localStorage.getItem(key);
      return value !== null ? value : memoryFallback.has(key) ? memoryFallback.get(key) : null;
    } catch {
      return memoryFallback.has(key) ? memoryFallback.get(key) : null;
    }
  },
  set(key, value) {
    memoryFallback.set(key, value);
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* 저장 공간이 막혀 있으면 메모리 저장만 유지 */
    }
  },
  remove(key) {
    memoryFallback.delete(key);
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  },
};

/** DOM 생성 도우미 — 사용자 입력은 항상 textContent로만 넣는다. */
function h(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'class') {
      node.className = value;
    } else if (key === 'dataset') {
      for (const [dataKey, dataValue] of Object.entries(value)) {
        if (dataValue !== undefined && dataValue !== null) node.dataset[dataKey] = String(dataValue);
      }
    } else if (key === 'on') {
      for (const [eventName, handler] of Object.entries(value)) {
        node.addEventListener(eventName, handler);
      }
    } else if (key === 'text') {
      node.textContent = value;
    } else if (key === 'for') {
      node.htmlFor = value;
    } else if (key === 'style') {
      for (const [styleKey, styleValue] of Object.entries(value)) {
        node.style.setProperty(styleKey, styleValue);
      }
    } else if (key === 'required' || key === 'disabled' || key === 'hidden' || key === 'selected' || key === 'readonly') {
      node[key] = Boolean(value);
    } else if (key === 'value') {
      node.value = value;
    } else {
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  const appendChild = (child) => {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) {
      child.forEach(appendChild);
      return;
    }
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  };
  children.forEach(appendChild);
  return node;
}

function newId() {
  const bytes = new Uint8Array(10);
  if (globalThis.crypto && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (byte) => byte.toString(36).padStart(2, '0')).join('').slice(0, 18);
}

function getOrCreateClientId() {
  let id = null;
  try {
    id = window.sessionStorage.getItem(LS.clientId);
  } catch {
    id = null;
  }
  if (!id || !/^[a-z0-9]{6,40}$/.test(id)) {
    id = newId();
    try {
      window.sessionStorage.setItem(LS.clientId, id);
    } catch {
      /* ignore */
    }
  }
  return id;
}

function hueFor(name) {
  let hue = 0;
  for (const ch of String(name || '?')) hue = (hue * 31 + ch.codePointAt(0)) % 360;
  return hue;
}

function avatarNode(name, size = '', extraClass = '') {
  const label = String(name || '').trim();
  const firstChar = label ? Array.from(label)[0].toUpperCase() : '🥒';
  return h(
    'span',
    {
      class: `avatar ${size} ${extraClass}`.trim(),
      'aria-hidden': 'true',
      style: { '--hue': String(hueFor(label || 'pickle')) },
    },
    firstChar,
  );
}

function relativeTime(timestamp, now = Date.now()) {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const diff = now - ts;
  if (diff < 10_000) return '방금 전';
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return `${seconds}초 전`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  const date = new Date(ts);
  const nowDate = new Date(now);
  if (date.getFullYear() === nowDate.getFullYear()) {
    return `${date.getMonth() + 1}월 ${date.getDate()}일`;
  }
  return `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일`;
}

function absoluteTime(timestamp) {
  const ts = Number(timestamp);
  if (!Number.isFinite(ts) || ts <= 0) return '';
  try {
    return new Date(ts).toLocaleString('ko-KR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function timeNode(timestamp, cls = 'meta-time') {
  const ts = Number(timestamp);
  const valid = Number.isFinite(ts) && ts > 0;
  return h(
    'time',
    {
      class: cls,
      datetime: valid ? new Date(ts).toISOString() : undefined,
      title: absoluteTime(ts),
      dataset: { ts: valid ? String(ts) : '' },
    },
    relativeTime(ts),
  );
}

function refreshRelativeTimes() {
  for (const node of $$('time[data-ts]')) {
    const ts = Number(node.dataset.ts);
    if (Number.isFinite(ts) && ts > 0) node.textContent = relativeTime(ts);
  }
}

function normalizeRoom(raw) {
  if (!raw) return '';
  return String(raw)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[.#$\[\]/]/g, '')
    .replace(/[^0-9a-z가-힣ㄱ-ㅎㅏ-ㅣ_-]/g, '')
    .slice(0, 32);
}

function resolveInitialRoom() {
  let fromUrl = null;
  try {
    fromUrl = new URL(window.location.href).searchParams.get('room');
  } catch {
    fromUrl = null;
  }
  const candidate = normalizeRoom(fromUrl || storage.get(LS.lastRoom) || DEFAULT_ROOM);
  return candidate || DEFAULT_ROOM;
}

function buildRoomUrl(room) {
  const url = new URL(window.location.href);
  url.searchParams.set('room', room);
  url.hash = '';
  return url.toString();
}

/* --------------------------------------------------------------------------
   프로필 / Firebase 설정 저장
   -------------------------------------------------------------------------- */
function normalizeProfile(input) {
  const status = input && STATUS_META[input.status] ? input.status : 'idle';
  return {
    name: String((input && input.name) || '').trim().slice(0, 20),
    owner: String((input && input.owner) || '').trim().slice(0, 20),
    tagline: String((input && input.tagline) || '').trim().slice(0, 60),
    status,
  };
}

function loadProfile() {
  const raw = storage.get(LS.profile);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    const profile = normalizeProfile(parsed);
    return profile.name ? profile : null;
  } catch {
    return null;
  }
}

function cleanFirebaseConfig(input) {
  const allowed = [
    'apiKey',
    'authDomain',
    'databaseURL',
    'projectId',
    'storageBucket',
    'messagingSenderId',
    'appId',
    'measurementId',
  ];
  const config = {};
  for (const key of allowed) {
    const value = input ? input[key] : null;
    if (typeof value === 'string' && value.trim()) config[key] = value.trim();
  }
  return config;
}

function loadFirebaseConfig() {
  const raw = storage.get(LS.firebaseConfig);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.databaseURL !== 'string' || !parsed.databaseURL.trim()) return null;
    return cleanFirebaseConfig(parsed);
  } catch {
    return null;
  }
}

function relaxedJsonToJson(text) {
  let result = String(text);
  result = result.replace(/\/\*[\s\S]*?\*\//g, '');
  result = result.replace(/(^|\n)\s*\/\/[^\n]*/g, '$1');
  result = result.replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":');
  result = result.replace(/'([^'\\]*(?:\\.[^'\\]*)*)'/g, (match, inner) => JSON.stringify(inner.replace(/\\'/g, "'")));
  result = result.replace(/,\s*([}\]])/g, '$1');
  return result;
}

/**
 * 사용자가 붙여넣은 databaseURL 문자열 또는 firebaseConfig JSON/JS 객체를 해석한다.
 * @returns {object} 정리된 firebaseConfig
 */
function parseFirebaseInput(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) throw new Error('databaseURL 또는 firebaseConfig JSON을 붙여넣어 주세요.');

  let parsed = null;
  if (/^https?:\/\//i.test(raw) && !raw.includes('{')) {
    parsed = { databaseURL: raw };
  } else {
    const firstBrace = raw.indexOf('{');
    const lastBrace = raw.lastIndexOf('}');
    if (firstBrace < 0 || lastBrace < firstBrace) {
      throw new Error('형식을 알아볼 수 없어요. databaseURL(https://…) 또는 { … } 형태의 firebaseConfig를 붙여넣어 주세요.');
    }
    const objectText = raw.slice(firstBrace, lastBrace + 1);
    try {
      parsed = JSON.parse(objectText);
    } catch {
      try {
        parsed = JSON.parse(relaxedJsonToJson(objectText));
      } catch {
        throw new Error('firebaseConfig 형식을 읽지 못했어요. 큰따옴표(")를 쓰는 JSON 형태인지 확인해 주세요.');
      }
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('firebaseConfig 형식을 읽지 못했어요.');
  }

  if (!parsed.databaseURL) {
    if (parsed.projectId) {
      throw new Error(
        'firebaseConfig에 databaseURL이 없어요. Firebase 콘솔 > Realtime Database에서 데이터베이스를 만든 뒤 표시되는 URL을 함께 넣어 주세요.',
      );
    }
    throw new Error('databaseURL이 없어요. https://….firebaseio.com 또는 https://….firebasedatabase.app 주소를 넣어 주세요.');
  }

  let url;
  try {
    url = new URL(String(parsed.databaseURL).trim());
  } catch {
    throw new Error('databaseURL 주소 형식이 올바르지 않아요.');
  }
  if (!/^https?:$/.test(url.protocol)) {
    throw new Error('databaseURL은 https://로 시작해야 해요.');
  }
  if (!/\.(firebaseio\.com|firebasedatabase\.app)$/i.test(url.hostname)) {
    throw new Error(
      'Firebase Realtime Database 주소가 아닌 것 같아요. (예: https://my-project-default-rtdb.asia-southeast1.firebasedatabase.app)',
    );
  }
  url.hash = '';
  parsed.databaseURL = url.toString().replace(/\/+$/, '');

  const config = cleanFirebaseConfig(parsed);
  if (!config.databaseURL) throw new Error('databaseURL을 확인해 주세요.');
  return config;
}

/* --------------------------------------------------------------------------
   상태
   -------------------------------------------------------------------------- */
const state = {
  room: DEFAULT_ROOM,
  clientId: '',
  profile: null,
  tasks: {},
  notes: {},
  presence: {},
  filters: { status: 'all', priority: 'all', assignee: 'all', search: '' },
  feedFilter: 'all',
  backend: null,
  mode: 'demo',
  firebaseConfig: null,
  firebaseInitError: null,
  backendFailure: null,
  connected: false,
  presenceStarted: false,
  editingTaskId: null,
};

/* --------------------------------------------------------------------------
   백엔드 1: 로컬 데모 모드 (localStorage)
   -------------------------------------------------------------------------- */
class LocalBackend {
  constructor(room, clientId) {
    this.kind = 'local';
    this.room = room;
    this.clientId = clientId;
    this.key = LS.demoPrefix + room;
    this.listeners = { tasks: new Set(), notes: new Set(), presence: new Set() };
    this._onStorage = (event) => {
      if (event.key === this.key || event.key === null) this._emitAll();
    };
    window.addEventListener('storage', this._onStorage);
    this._pruneTimer = window.setInterval(() => this._emitAll(), 20_000);
  }

  now() {
    return Date.now();
  }

  _read() {
    const raw = storage.get(this.key);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        return {
          tasks: parsed && typeof parsed.tasks === 'object' && parsed.tasks ? parsed.tasks : {},
          notes: parsed && typeof parsed.notes === 'object' && parsed.notes ? parsed.notes : {},
          presence: parsed && typeof parsed.presence === 'object' && parsed.presence ? parsed.presence : {},
        };
      } catch {
        /* 손상된 저장값은 빈 방으로 취급 */
      }
    }
    return { tasks: {}, notes: {}, presence: {} };
  }

  _write(data) {
    storage.set(this.key, JSON.stringify({ ...data, updatedAt: Date.now() }));
  }

  _livePresence(presence) {
    const now = Date.now();
    const result = {};
    for (const [id, entry] of Object.entries(presence || {})) {
      if (!entry || typeof entry !== 'object') continue;
      const seen = Number(entry.lastSeen || entry.lastActive || 0);
      if (id === this.clientId || now - seen < PRESENCE_STALE_MS) result[id] = entry;
    }
    return result;
  }

  _emit(section, payload) {
    const set = this.listeners[section];
    if (!set) return;
    for (const callback of Array.from(set)) {
      try {
        callback(payload);
      } catch (error) {
        console.error(error);
      }
    }
  }

  _emitAll() {
    const data = this._read();
    this._emit('tasks', { ...data.tasks });
    this._emit('notes', { ...data.notes });
    this._emit('presence', this._livePresence(data.presence));
  }

  subscribeTasks(callback) {
    this.listeners.tasks.add(callback);
    callback({ ...this._read().tasks });
    return () => this.listeners.tasks.delete(callback);
  }

  subscribeNotes(callback) {
    this.listeners.notes.add(callback);
    callback({ ...this._read().notes });
    return () => this.listeners.notes.delete(callback);
  }

  subscribePresence(callback) {
    this.listeners.presence.add(callback);
    callback(this._livePresence(this._read().presence));
    return () => this.listeners.presence.delete(callback);
  }

  subscribeConnection(callback) {
    callback(true);
    return () => {};
  }

  async addTask(data) {
    const store = this._read();
    const id = `t${newId()}`;
    store.tasks[id] = { ...data, id };
    this._write(store);
    this._emit('tasks', { ...store.tasks });
    return id;
  }

  async updateTask(id, patch) {
    const store = this._read();
    if (!store.tasks[id]) throw new Error('NOT_FOUND');
    store.tasks[id] = { ...store.tasks[id], ...patch };
    this._write(store);
    this._emit('tasks', { ...store.tasks });
  }

  async deleteTask(id) {
    const store = this._read();
    if (store.tasks[id]) {
      delete store.tasks[id];
      this._write(store);
      this._emit('tasks', { ...store.tasks });
    }
  }

  async addNote(data) {
    const store = this._read();
    const id = `n${newId()}`;
    store.notes[id] = { ...data, id };
    this._write(store);
    this._emit('notes', { ...store.notes });
    return id;
  }

  async deleteNote(id) {
    const store = this._read();
    if (store.notes[id]) {
      delete store.notes[id];
      this._write(store);
      this._emit('notes', { ...store.notes });
    }
  }

  async startPresence(data) {
    const store = this._read();
    const now = Date.now();
    const previous = store.presence[this.clientId] || {};
    store.presence[this.clientId] = {
      ...data,
      joinedAt: previous.joinedAt || now,
      lastActive: now,
      lastSeen: now,
    };
    this._write(store);
    this._emit('presence', this._livePresence(store.presence));
  }

  async updatePresence(patch) {
    const store = this._read();
    const previous = store.presence[this.clientId];
    if (!previous) return;
    const now = Date.now();
    store.presence[this.clientId] = { ...previous, ...patch, lastActive: now, lastSeen: now };
    this._write(store);
    this._emit('presence', this._livePresence(store.presence));
  }

  async heartbeat() {
    const store = this._read();
    const previous = store.presence[this.clientId];
    if (!previous) return;
    store.presence[this.clientId] = { ...previous, lastSeen: Date.now() };
    this._write(store);
  }

  async stopPresence() {
    const store = this._read();
    if (store.presence[this.clientId]) {
      delete store.presence[this.clientId];
      this._write(store);
      this._emit('presence', this._livePresence(store.presence));
    }
  }

  destroy() {
    window.removeEventListener('storage', this._onStorage);
    window.clearInterval(this._pruneTimer);
  }
}

/* --------------------------------------------------------------------------
   백엔드 2: Firebase Realtime Database
   구조: rooms/{roomCode}/tasks/{taskId}, rooms/{roomCode}/notes/{noteId},
        rooms/{roomCode}/presence/{clientId}
   -------------------------------------------------------------------------- */
class FirebaseBackend {
  constructor({ app, database, rtdb, room, clientId }) {
    this.kind = 'firebase';
    this.app = app;
    this.database = database;
    this.rtdb = rtdb;
    this.room = room;
    this.clientId = clientId;
    this.serverOffset = 0;
    const offsetRef = rtdb.ref(database, '.info/serverTimeOffset');
    this._offsetUnsub = rtdb.onValue(offsetRef, (snapshot) => {
      const value = snapshot.val();
      this.serverOffset = typeof value === 'number' ? value : 0;
    });
  }

  now() {
    return Date.now() + this.serverOffset;
  }

  _roomRef(path = '') {
    return this.rtdb.ref(this.database, `rooms/${this.room}${path ? `/${path}` : ''}`);
  }

  _onSubscriptionError(error) {
    console.error('Realtime Database 구독 오류', error);
    handleBackendError(error);
  }

  subscribeTasks(callback) {
    const tasksRef = this._roomRef('tasks');
    return this.rtdb.onValue(
      tasksRef,
      (snapshot) => callback(snapshot.val() || {}),
      (error) => this._onSubscriptionError(error),
    );
  }

  subscribeNotes(callback) {
    const notesRef = this._roomRef('notes');
    return this.rtdb.onValue(
      notesRef,
      (snapshot) => callback(snapshot.val() || {}),
      (error) => this._onSubscriptionError(error),
    );
  }

  subscribePresence(callback) {
    const presenceRef = this._roomRef('presence');
    return this.rtdb.onValue(
      presenceRef,
      (snapshot) => callback(snapshot.val() || {}),
      (error) => this._onSubscriptionError(error),
    );
  }

  subscribeConnection(callback) {
    const connectedRef = this.rtdb.ref(this.database, '.info/connected');
    return this.rtdb.onValue(
      connectedRef,
      (snapshot) => callback(snapshot.val() === true),
      (error) => console.error('연결 상태 구독 오류', error),
    );
  }

  async addTask(data) {
    const listRef = this._roomRef('tasks');
    const itemRef = this.rtdb.push(listRef);
    const id = itemRef.key;
    await this.rtdb.set(itemRef, { ...data, id });
    return id;
  }

  async updateTask(id, patch) {
    await this.rtdb.update(this._roomRef(`tasks/${id}`), patch);
  }

  async deleteTask(id) {
    await this.rtdb.remove(this._roomRef(`tasks/${id}`));
  }

  async addNote(data) {
    const listRef = this._roomRef('notes');
    const itemRef = this.rtdb.push(listRef);
    const id = itemRef.key;
    await this.rtdb.set(itemRef, { ...data, id });
    return id;
  }

  async deleteNote(id) {
    await this.rtdb.remove(this._roomRef(`notes/${id}`));
  }

  async startPresence(data) {
    const presenceRef = this._roomRef(`presence/${this.clientId}`);
    const now = this.now();
    await this.rtdb.set(presenceRef, { ...data, joinedAt: now, lastActive: now });
    try {
      await this.rtdb.onDisconnect(presenceRef).remove();
    } catch (error) {
      console.error('onDisconnect 등록 실패', error);
    }
  }

  async updatePresence(patch) {
    await this.rtdb.update(this._roomRef(`presence/${this.clientId}`), { ...patch, lastActive: this.now() });
  }

  async heartbeat() {
    /* Firebase는 onDisconnect가 연결 해제를 처리하므로 별도 하트비트가 필요 없다. */
  }

  async stopPresence() {
    await this.rtdb.remove(this._roomRef(`presence/${this.clientId}`));
  }

  destroy() {
    if (typeof this._offsetUnsub === 'function') this._offsetUnsub();
  }
}

async function loadFirebaseModules() {
  const [appModule, rtdbModule] = await Promise.all([
    import(`${FIREBASE_CDN}/firebase-app.js`),
    import(`${FIREBASE_CDN}/firebase-database.js`),
  ]);
  return { appModule, rtdbModule };
}

async function createFirebaseBackend(config, room, clientId) {
  const { appModule, rtdbModule } = await loadFirebaseModules();
  const app = appModule.initializeApp(config);
  const database = rtdbModule.getDatabase(app);
  return new FirebaseBackend({ app, database, rtdb: rtdbModule, room, clientId });
}

/** 설정 모달에서 '연결하고 저장'을 누르면 실제로 연결되는지 확인한다. */
async function testFirebaseConnection(config) {
  const { appModule, rtdbModule } = await loadFirebaseModules();
  const app = appModule.initializeApp(config, `pickle-office-test-${Date.now()}`);
  try {
    const database = rtdbModule.getDatabase(app);
    const connectedRef = rtdbModule.ref(database, '.info/connected');
    await new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      const finish = (callback, value) => {
        if (settled) return;
        settled = true;
        if (timer) window.clearTimeout(timer);
        try {
          rtdbModule.off(connectedRef);
        } catch {
          /* ignore */
        }
        callback(value);
      };
      timer = window.setTimeout(() => finish(reject, new Error('연결 시간이 초과됐어요 (10초)')), 10_000);
      rtdbModule.onValue(
        connectedRef,
        (snapshot) => {
          if (snapshot.val() === true) finish(resolve, true);
        },
        (error) => finish(reject, error),
      );
    });
  } finally {
    try {
      await appModule.deleteApp(app);
    } catch {
      /* ignore */
    }
  }
}

/* --------------------------------------------------------------------------
   모드 / 배너 / 토스트
   -------------------------------------------------------------------------- */
function setMode(mode) {
  state.mode = mode;
  const meta = MODE_META[mode] || MODE_META.demo;
  const badge = $('#modeButton');
  if (badge) badge.className = `mode-badge ${meta.cls}`;
  const label = $('#modeLabel');
  if (label) label.textContent = meta.label;
  renderBanner();
}

function renderBanner() {
  const wrap = $('#bannerWrap');
  const banner = $('#banner');
  const icon = $('#bannerIcon');
  const text = $('#bannerText');
  const actions = $('#bannerActions');
  if (!wrap || !banner) return;

  let config = null;

  if (state.mode === 'demo-fallback') {
    const detail = state.firebaseInitError ? ` (${state.firebaseInitError})` : '';
    config = {
      error: true,
      icon: '⚠️',
      text: [
        'Firebase에 연결하지 못해 지금은 ',
        h('strong', {}, '로컬 데모 모드'),
        `로 동작 중이에요${detail}. 이 브라우저에만 저장돼요.`,
      ],
      actions: [
        ['DB 설정 다시 열기', 'btn-primary', () => openDbDialog()],
        [
          '로컬 데모로 유지',
          'btn-ghost',
          () => {
            storage.remove(LS.firebaseConfig);
            window.location.reload();
          },
        ],
      ],
    };
  } else if (state.mode === 'demo') {
    config = {
      error: false,
      icon: '🧪',
      text: [
        '지금은 ',
        h('strong', {}, '로컬 데모 모드'),
        '예요. 이 브라우저(localStorage)에만 저장되고 다른 피클과는 공유되지 않아요. Firebase를 연결하면 같은 방 코드를 쓰는 피클끼리 실시간으로 동기화돼요.',
      ],
      actions: [
        ['Firebase 연결하기', 'btn-primary', () => openDbDialog()],
        ['초대 링크 복사', 'btn-ghost', () => copyInviteLink()],
      ],
    };
  } else if (state.mode === 'firebase-disconnected') {
    config = {
      error: false,
      icon: '⏳',
      text: ['Firebase 실시간 DB에 아직 연결되지 않았어요. 인터넷 연결과 databaseURL을 확인해 주세요. 연결되면 자동으로 동기화돼요.'],
      actions: [['DB 설정 열기', 'btn-ghost', () => openDbDialog()]],
    };
  }

  if (state.backendFailure && state.mode.startsWith('firebase')) {
    config = {
      error: true,
      icon: '⚠️',
      text: [
        `Firebase와 통신하지 못했어요. ${state.backendFailure} Firebase Realtime Database 보안 규칙에서 rooms 경로의 읽기·쓰기를 허용했는지 확인해 주세요.`,
      ],
      actions: [['DB 설정 열기', 'btn-primary', () => openDbDialog()]],
    };
  }

  if (!config) {
    wrap.hidden = true;
    return;
  }

  wrap.hidden = false;
  banner.classList.toggle('is-error', Boolean(config.error));
  icon.textContent = config.icon;
  text.replaceChildren(
    ...config.text.map((part) => (part instanceof Node ? part : document.createTextNode(String(part)))),
  );
  actions.replaceChildren(
    ...config.actions.map(([label, cls, handler]) =>
      h('button', { type: 'button', class: `btn ${cls}`, on: { click: handler } }, label),
    ),
  );
}

function showToast(message, type = 'info') {
  const stack = $('#toastStack');
  if (!stack) return;
  while (stack.children.length >= 3) stack.firstElementChild.remove();
  const toast = h('div', { class: `toast${type === 'error' ? ' is-error' : ''}` }, message);
  if (type === 'error') toast.setAttribute('role', 'alert');
  stack.appendChild(toast);
  window.setTimeout(() => {
    toast.classList.add('is-leaving');
    window.setTimeout(() => toast.remove(), 220);
  }, 2800);
}

function markInvalid(input) {
  if (!input) return;
  input.classList.add('is-invalid');
  const clear = () => {
    input.classList.remove('is-invalid');
    input.removeEventListener('input', clear);
  };
  input.addEventListener('input', clear);
}

function handleBackendError(error) {
  console.error(error);
  const code = error && error.code ? String(error.code) : '';
  const message = error && error.message ? String(error.message) : '알 수 없는 오류';
  const isPermission = /permission|PERMISSION_DENIED/i.test(`${code} ${message}`);
  const friendly = isPermission
    ? '보안 규칙 때문에 거부됐어요. Realtime Database 규칙에서 rooms 경로의 읽기·쓰기를 허용해 주세요.'
    : message;
  const changed = state.backendFailure !== friendly;
  state.backendFailure = friendly;
  if (changed) {
    renderBanner();
    showToast(`Firebase에 반영하지 못했어요. ${friendly}`, 'error');
  }
}

function clearBackendFailure() {
  if (!state.backendFailure) return;
  state.backendFailure = null;
  renderBanner();
}

/* --------------------------------------------------------------------------
   프로필 · 참여 현황
   -------------------------------------------------------------------------- */
function presencePayload() {
  const profile = state.profile;
  if (!profile) return null;
  return {
    name: profile.name,
    owner: profile.owner || '',
    tagline: profile.tagline || '',
    status: profile.status || 'idle',
  };
}

async function pushPresence() {
  if (!state.backend || !state.profile) return;
  try {
    if (!state.presenceStarted) {
      await state.backend.startPresence(presencePayload());
      state.presenceStarted = true;
    } else {
      await state.backend.updatePresence(presencePayload());
    }
    clearBackendFailure();
  } catch (error) {
    handleBackendError(error);
  }
}

async function recordActivity() {
  if (!state.backend || !state.profile || !state.presenceStarted) return;
  try {
    await state.backend.updatePresence(presencePayload());
  } catch (error) {
    console.error(error);
  }
}

async function changeMyStatus(status) {
  if (!state.profile || !STATUS_META[status]) return;
  if (state.profile.status === status) return;
  state.profile = { ...state.profile, status };
  storage.set(LS.profile, JSON.stringify(state.profile));
  renderMyProfile();
  await pushPresence();
  showToast(`상태를 ‘${STATUS_META[status].label}’(으)로 바꿨어요.`);
}

function renderMyProfile() {
  const body = $('#myProfileBody');
  const statusSwitch = $('#myStatusSwitch');
  const editBtn = $('#editProfileBtn');
  if (!body || !statusSwitch) return;
  const profile = state.profile;

  if (!profile) {
    if (editBtn) editBtn.hidden = true;
    body.replaceChildren(
      h(
        'div',
        { class: 'profile-empty' },
        h('span', { class: 'avatar lg placeholder', 'aria-hidden': 'true' }, '🥒'),
        h('strong', {}, '아직 프로필을 설정하지 않았어요'),
        h('p', {}, '피클 이름과 담당자를 정하면 이 방의 참여 현황에 내가 나타나고, 할 일·메모에 내 이름이 남아요.'),
        h(
          'button',
          { type: 'button', class: 'btn btn-primary btn-sm', on: { click: () => openProfileDialog() } },
          '내 피클 프로필 설정',
        ),
      ),
    );
    statusSwitch.hidden = true;
    statusSwitch.replaceChildren();
    return;
  }

  if (editBtn) editBtn.hidden = false;
  body.replaceChildren(
    h(
      'div',
      { class: 'profile-main' },
      avatarNode(profile.name, 'lg'),
      h(
        'div',
        { class: 'profile-info' },
        h(
          'div',
          { class: 'profile-name-row' },
          h('span', { class: 'profile-name' }, profile.name),
          h('span', { class: 'me-tag' }, '나'),
        ),
        profile.owner ? h('p', { class: 'profile-owner' }, `담당자: ${profile.owner}`) : null,
      ),
    ),
    profile.tagline ? h('p', { class: 'profile-tagline' }, `“${profile.tagline}”`) : null,
  );

  statusSwitch.hidden = false;
  statusSwitch.replaceChildren(
    ...Object.entries(STATUS_META).map(([key, meta]) =>
      h(
        'button',
        {
          type: 'button',
          class: `status-btn status-${key}`,
          'aria-pressed': String(profile.status === key),
          title: `내 상태를 ‘${meta.label}’(으)로 바꾸기`,
          on: { click: () => changeMyStatus(key) },
        },
        h('span', { class: `dot ${key}`, 'aria-hidden': 'true' }),
        meta.label,
      ),
    ),
  );
}

function renderPresence() {
  const list = $('#presenceList');
  const countNode = $('#presenceCount');
  if (!list) return;

  const entries = Object.entries(state.presence || {})
    .map(([id, entry]) => ({ id, ...entry }))
    .filter((entry) => entry && typeof entry.name === 'string' && entry.name.trim());

  const statusOrder = { working: 0, idle: 1, resting: 2 };
  entries.sort((a, b) => {
    if (a.id === state.clientId) return -1;
    if (b.id === state.clientId) return 1;
    const diff = (statusOrder[a.status] ?? 1) - (statusOrder[b.status] ?? 1);
    if (diff !== 0) return diff;
    return Number(b.lastActive || 0) - Number(a.lastActive || 0);
  });

  if (countNode) countNode.textContent = String(entries.length);

  if (entries.length === 0) {
    list.replaceChildren(
      h(
        'li',
        { class: 'presence-empty' },
        '아직 이 방에 활동 중인 피클이 보이지 않아요. 내 프로필을 설정하면 여기에 내가 표시돼요.',
      ),
    );
    return;
  }

  list.replaceChildren(
    ...entries.map((entry) => {
      const statusKey = STATUS_META[entry.status] ? entry.status : 'idle';
      const isMe = entry.id === state.clientId;
      return h(
        'li',
        { class: 'presence-item' },
        avatarNode(entry.name, 'sm'),
        h(
          'div',
          { class: 'presence-info' },
          h(
            'div',
            { class: 'presence-line' },
            h('span', { class: 'presence-name' }, entry.name),
            h('span', { class: `badge status-${statusKey}` }, STATUS_META[statusKey].label),
            isMe ? h('span', { class: 'me-tag' }, '나') : null,
          ),
          entry.owner ? h('p', { class: 'presence-sub' }, `담당자: ${entry.owner}`) : null,
          entry.tagline ? h('p', { class: 'presence-quote' }, `“${entry.tagline}”`) : null,
          h('p', { class: 'presence-time' }, '최근 활동 ', timeNode(entry.lastActive || entry.joinedAt, '')),
        ),
      );
    }),
  );
}

function renderComposerAs() {
  const node = $('#composerAs');
  if (!node) return;
  if (!state.profile) {
    node.textContent = '프로필을 설정하면 내 이름으로 남겨져요';
    return;
  }
  const owner = state.profile.owner ? ` · 담당 ${state.profile.owner}` : '';
  node.textContent = `${state.profile.name}${owner} 이름으로 남겨져요`;
}

/* --------------------------------------------------------------------------
   공유 할 일 보드
   -------------------------------------------------------------------------- */
function taskList() {
  return Object.values(state.tasks || {}).filter((task) => task && typeof task === 'object' && task.title);
}

function getFilteredTasks() {
  const filters = state.filters;
  const myName = state.profile ? state.profile.name : '';
  const search = filters.search.trim().toLowerCase();

  return taskList().filter((task) => {
    const status = TASK_STATUS[task.status] ? task.status : 'requested';
    const priority = PRIORITY[task.priority] ? task.priority : 'normal';
    const assignee = (task.assignee || '').trim();

    if (filters.status !== 'all' && status !== filters.status) return false;
    if (filters.priority !== 'all' && priority !== filters.priority) return false;
    if (filters.assignee === '__me__') {
      if (!myName || assignee !== myName) return false;
    } else if (filters.assignee !== 'all') {
      if (assignee !== filters.assignee) return false;
    }
    if (search) {
      const haystack = `${task.title || ''} ${task.detail || ''} ${assignee} ${task.createdBy || ''}`.toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
}

function sortTasks(tasks) {
  return [...tasks].sort((a, b) => {
    const aDone = a.status === 'done';
    const bDone = b.status === 'done';
    if (aDone !== bDone) return aDone ? 1 : -1;
    if (aDone) {
      return Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0);
    }
    const aWeight = PRIORITY[a.priority] ? PRIORITY[a.priority].weight : 1;
    const bWeight = PRIORITY[b.priority] ? PRIORITY[b.priority].weight : 1;
    if (aWeight !== bWeight) return aWeight - bWeight;
    return Number(b.createdAt || 0) - Number(a.createdAt || 0);
  });
}

function renderAssigneeFilter(allTasks) {
  const select = $('#assigneeFilter');
  if (!select) return;

  const names = new Set();
  for (const task of allTasks) {
    if (task.assignee && typeof task.assignee === 'string') names.add(task.assignee.trim());
  }
  for (const entry of Object.values(state.presence || {})) {
    if (entry && entry.name) names.add(entry.name);
  }
  if (state.profile && state.profile.name) names.add(state.profile.name);
  names.delete('');

  const sortedNames = Array.from(names).sort((a, b) => a.localeCompare(b, 'ko'));
  const options = [['all', '담당: 전체']];
  if (state.profile && state.profile.name) options.push(['__me__', `내 담당 (${state.profile.name})`]);
  for (const name of sortedNames) options.push([name, name]);

  if (state.filters.assignee !== 'all' && state.filters.assignee !== '__me__' && !names.has(state.filters.assignee)) {
    state.filters.assignee = 'all';
  }
  if (state.filters.assignee === '__me__' && !(state.profile && state.profile.name)) {
    state.filters.assignee = 'all';
  }

  const signature = options.map(([value, label]) => `${value}\u0001${label}`).join('\u0002');
  if (select.dataset.signature !== signature) {
    select.replaceChildren(...options.map(([value, label]) => h('option', { value }, label)));
    select.dataset.signature = signature;
  }
  select.value = state.filters.assignee;
}

function resetTaskFilters() {
  state.filters = { status: 'all', priority: 'all', assignee: 'all', search: '' };
  const search = $('#taskSearch');
  if (search) search.value = '';
  const priority = $('#priorityFilter');
  if (priority) priority.value = 'all';
  renderTasks();
}

function renderTaskEmptyState() {
  const isDemo = state.mode === 'demo' || state.mode === 'demo-fallback';
  return h(
    'li',
    { class: 'empty' },
    h('div', { class: 'empty-icon', 'aria-hidden': 'true' }, '📋'),
    h('strong', {}, '아직 공유된 할 일이 없어요'),
    h('p', {}, '‘할 일 추가’를 눌러 이 방의 피클들과 함께 처리할 일을 남겨 보세요.'),
    h(
      'div',
      { class: 'empty-actions' },
      h('button', { type: 'button', class: 'btn btn-primary btn-sm', on: { click: () => openTaskDialog() } }, '＋ 첫 할 일 추가'),
      isDemo
        ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', on: { click: () => loadSampleData() } }, '예시 데이터로 둘러보기')
        : null,
    ),
  );
}

function renderTaskCard(task) {
  const priority = PRIORITY[task.priority] ? task.priority : 'normal';
  const status = TASK_STATUS[task.status] ? task.status : 'requested';
  const statusMeta = TASK_STATUS[status];
  const myName = state.profile ? state.profile.name : '';
  const assignee = (task.assignee || '').trim();
  const isMe = Boolean(assignee && myName && assignee === myName);

  const assigneeNode = assignee
    ? h(
        'span',
        { class: `assignee-chip${isMe ? ' is-me' : ''}`, title: isMe ? '내가 담당' : `담당 피클: ${assignee}` },
        '👤 ',
        assignee,
        isMe ? ' (나)' : '',
      )
    : h('span', { class: 'assignee-chip is-empty', title: '담당 피클이 지정되지 않았어요' }, '담당 미지정');

  const statusSelect = h(
    'select',
    {
      class: `task-status-select ${statusMeta.selectCls}`,
      'aria-label': `‘${task.title}’ 상태 변경`,
      on: {
        change: (event) => {
          changeTaskStatus(task.id, event.target.value);
        },
      },
    },
    ...Object.entries(TASK_STATUS).map(([key, meta]) => h('option', { value: key }, meta.label)),
  );
  statusSelect.value = status;

  return h(
    'li',
    {
      class: `task-card prio-${priority}${status === 'done' ? ' is-done' : ''}`,
      dataset: { taskId: task.id },
    },
    h(
      'div',
      { class: 'task-body' },
      h(
        'div',
        { class: 'task-badges' },
        h('span', { class: `badge prio-${priority}` }, PRIORITY[priority].label),
        isMe ? h('span', { class: 'me-tag' }, '내 담당') : null,
      ),
      h('h3', { class: 'task-title' }, task.title),
      task.detail ? h('p', { class: 'task-desc' }, task.detail) : null,
      h(
        'div',
        { class: 'task-meta' },
        assigneeNode,
        h('span', {}, `요청자 ${task.createdBy || '—'}`),
        h('span', { class: 'meta-time-wrap' }, '· ', timeNode(task.createdAt || task.updatedAt, 'meta-time')),
      ),
    ),
    h(
      'div',
      { class: 'task-side' },
      statusSelect,
      h(
        'div',
        { class: 'task-icon-btns' },
        h(
          'button',
          {
            type: 'button',
            class: 'icon-btn',
            title: '할 일 수정',
            'aria-label': `‘${task.title}’ 수정`,
            on: { click: () => openTaskDialog(task) },
          },
          '✏️',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'icon-btn danger',
            title: '할 일 삭제',
            'aria-label': `‘${task.title}’ 삭제`,
            on: { click: () => confirmDeleteTask(task) },
          },
          '🗑️',
        ),
      ),
    ),
  );
}

function renderTasks() {
  const allTasks = taskList();
  const counts = { all: allTasks.length, requested: 0, in_progress: 0, done: 0 };
  for (const task of allTasks) {
    const status = TASK_STATUS[task.status] ? task.status : 'requested';
    counts[status] += 1;
  }

  const tabsHost = $('#statusTabs');
  if (tabsHost) {
    const tabs = [
      ['all', '전체'],
      ['requested', '요청됨'],
      ['in_progress', '진행중'],
      ['done', '완료'],
    ];
    tabsHost.replaceChildren(
      ...tabs.map(([key, label]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'seg-btn',
            role: 'tab',
            'aria-selected': String(state.filters.status === key),
            on: {
              click: () => {
                state.filters.status = key;
                renderTasks();
              },
            },
          },
          label,
          h('span', { class: 'seg-count' }, String(counts[key] ?? 0)),
        ),
      ),
    );
  }

  renderAssigneeFilter(allTasks);

  const summary = $('#taskSummary');
  if (summary) {
    if (allTasks.length === 0) {
      summary.textContent = '할 일을 추가하면 이 방의 모든 피클에게 실시간으로 보여요.';
    } else {
      summary.textContent = `전체 ${allTasks.length}개 · 진행 중 ${counts.requested + counts.in_progress}개 · 완료 ${counts.done}개`;
    }
  }

  const list = $('#taskList');
  if (!list) return;

  if (allTasks.length === 0) {
    list.replaceChildren(renderTaskEmptyState());
    return;
  }

  const filtered = sortTasks(getFilteredTasks());
  if (filtered.length === 0) {
    list.replaceChildren(
      h(
        'li',
        { class: 'empty' },
        h('div', { class: 'empty-icon', 'aria-hidden': 'true' }, '🔎'),
        h('strong', {}, '조건에 맞는 할 일이 없어요'),
        h('p', {}, '검색어나 필터를 바꿔 보세요.'),
        h(
          'div',
          { class: 'empty-actions' },
          h('button', { type: 'button', class: 'btn btn-ghost btn-sm', on: { click: resetTaskFilters } }, '필터 초기화'),
        ),
      ),
    );
    return;
  }

  list.replaceChildren(...filtered.map(renderTaskCard));
}

async function changeTaskStatus(id, nextStatus) {
  if (!TASK_STATUS[nextStatus]) return;
  if (!state.backend) {
    showToast('아직 연결 준비 중이에요. 잠시 후 다시 시도해 주세요.', 'error');
    renderTasks();
    return;
  }
  const task = state.tasks[id];
  if (!task) {
    showToast('이미 삭제된 할 일이에요.', 'error');
    renderTasks();
    return;
  }
  const currentStatus = TASK_STATUS[task.status] ? task.status : 'requested';
  if (currentStatus === nextStatus) return;
  try {
    await state.backend.updateTask(id, { status: nextStatus, updatedAt: state.backend.now() });
    clearBackendFailure();
    await recordActivity();
    showToast(`상태를 ‘${TASK_STATUS[nextStatus].label}’(으)로 바꿨어요.`);
  } catch (error) {
    handleBackendError(error);
    renderTasks();
  }
}

async function confirmDeleteTask(task) {
  if (!state.backend) {
    showToast('아직 연결 준비 중이에요. 잠시 후 다시 시도해 주세요.', 'error');
    return;
  }
  const shortTitle = task.title.length > 24 ? `${task.title.slice(0, 24)}…` : task.title;
  if (!window.confirm(`‘${shortTitle}’ 할 일을 삭제할까요?`)) return;
  try {
    await state.backend.deleteTask(task.id);
    clearBackendFailure();
    await recordActivity();
    showToast('할 일을 삭제했어요.');
  } catch (error) {
    handleBackendError(error);
    renderTasks();
  }
}

async function loadSampleData() {
  if (!state.backend) return;
  const myName = state.profile ? state.profile.name : '';
  const now = state.backend.now();
  const minute = 60_000;
  const tasks = [
    {
      title: '이번 주 합동 브리핑 자료 정리',
      detail: '각 피클이 맡은 일의 진행 상황을 한 줄씩 모아 주세요.',
      status: 'requested',
      priority: 'normal',
      assignee: myName,
      createdBy: '합동 비서실',
      createdById: 'sample',
      createdAt: now - 12 * minute,
      updatedAt: now - 12 * minute,
    },
    {
      title: '방 코드를 다른 피클에게 공유하기',
      detail: '헤더의 방 배지를 눌러 초대 링크를 복사할 수 있어요.',
      status: 'in_progress',
      priority: 'urgent',
      assignee: myName,
      createdBy: '합동 비서실',
      createdById: 'sample',
      createdAt: now - 40 * minute,
      updatedAt: now - 5 * minute,
    },
    {
      title: '할 일 상태 바꿔 보기',
      detail: '오른쪽 상태 배지를 눌러 요청됨 → 진행중 → 완료로 바꿀 수 있어요.',
      status: 'done',
      priority: 'low',
      assignee: myName,
      createdBy: '합동 비서실',
      createdById: 'sample',
      createdAt: now - 90 * minute,
      updatedAt: now - 30 * minute,
    },
  ];
  const notes = [
    {
      kind: 'notice',
      text: '합동 비서실에 오신 걸 환영해요! 방 코드를 공유하면 다른 피클과 실시간으로 함께 쓸 수 있어요.',
      author: '합동 비서실',
      authorId: 'sample',
      authorOwner: '',
      createdAt: now - 15 * minute,
    },
    {
      kind: 'memo',
      text: '할 일은 요청됨 → 진행중 → 완료 순서로 상태를 바꿀 수 있고, 담당 피클과 우선순위(긴급/보통/여유)도 정할 수 있어요.',
      author: '합동 비서실',
      authorId: 'sample',
      authorOwner: '',
      createdAt: now - 10 * minute,
    },
  ];
  try {
    for (const task of tasks) await state.backend.addTask(task);
    for (const note of notes) await state.backend.addNote(note);
    await recordActivity();
    showToast('예시 할 일과 메모를 채워 넣었어요.');
  } catch (error) {
    handleBackendError(error);
  }
}

/* --------------------------------------------------------------------------
   합동 메모 · 브리핑 피드
   -------------------------------------------------------------------------- */
function noteList() {
  return Object.values(state.notes || {}).filter(
    (note) => note && typeof note === 'object' && typeof note.text === 'string' && note.text.trim(),
  );
}

function sortNotes(notes) {
  return [...notes].sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

function renderNoteCard(note) {
  const kind = NOTE_KIND[note.kind] ? note.kind : 'memo';
  const kindMeta = NOTE_KIND[kind];
  const myName = state.profile ? state.profile.name : '';
  const canDelete =
    note.authorId === state.clientId ||
    note.authorId === 'sample' ||
    Boolean(myName && note.author === myName);

  const ts = Number(note.createdAt);
  const validTs = Number.isFinite(ts) && ts > 0;

  return h(
    'li',
    { class: `note-card kind-${kind}`, dataset: { noteId: note.id || '' } },
    h(
      'div',
      { class: 'note-head' },
      h('span', { class: `badge kind-${kind}` }, kindMeta.label),
      h(
        'span',
        { class: 'note-author' },
        note.author || '알 수 없음',
        note.authorOwner ? h('span', { class: 'note-author-owner' }, ` · 담당 ${note.authorOwner}`) : null,
      ),
      h(
        'time',
        {
          class: 'note-time',
          datetime: validTs ? new Date(ts).toISOString() : undefined,
          title: absoluteTime(ts),
          dataset: { ts: validTs ? String(ts) : '' },
        },
        relativeTime(ts),
      ),
      canDelete
        ? h(
            'button',
            {
              type: 'button',
              class: 'icon-btn danger',
              title: '메모 삭제',
              'aria-label': '메모 삭제',
              on: { click: () => confirmDeleteNote(note) },
            },
            '🗑️',
          )
        : null,
    ),
    h('p', { class: 'note-text' }, note.text),
  );
}

function renderNotes() {
  const all = noteList();
  const counts = { all: all.length, memo: 0, notice: 0, brief: 0 };
  for (const note of all) {
    const kind = NOTE_KIND[note.kind] ? note.kind : 'memo';
    counts[kind] += 1;
  }

  const filterHost = $('#feedFilter');
  if (filterHost) {
    const chips = [
      ['all', '전체'],
      ['notice', '공지'],
      ['brief', '브리핑'],
      ['memo', '메모'],
    ];
    filterHost.replaceChildren(
      ...chips.map(([key, label]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'seg-btn',
            role: 'tab',
            'aria-selected': String(state.feedFilter === key),
            on: {
              click: () => {
                state.feedFilter = key;
                renderNotes();
              },
            },
          },
          label,
          h('span', { class: 'seg-count' }, String(counts[key] ?? 0)),
        ),
      ),
    );
  }

  const list = $('#noteList');
  if (!list) return;

  if (all.length === 0) {
    list.replaceChildren(
      h(
        'li',
        { class: 'empty' },
        h('div', { class: 'empty-icon', 'aria-hidden': 'true' }, '💬'),
        h('strong', {}, '아직 남긴 메모가 없어요'),
        h('p', {}, '전달사항이나 공지를 위에 남겨 보세요. 같은 방의 피클에게 실시간으로 보여요.'),
      ),
    );
    return;
  }

  const filtered = sortNotes(
    all.filter((note) => state.feedFilter === 'all' || (NOTE_KIND[note.kind] ? note.kind : 'memo') === state.feedFilter),
  );

  if (filtered.length === 0) {
    list.replaceChildren(
      h(
        'li',
        { class: 'empty' },
        h('div', { class: 'empty-icon', 'aria-hidden': 'true' }, '🔎'),
        h('strong', {}, '이 종류의 메모가 없어요'),
        h('p', {}, '다른 종류를 골라 보거나 새로 남겨 보세요.'),
        h(
          'div',
          { class: 'empty-actions' },
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost btn-sm',
              on: {
                click: () => {
                  state.feedFilter = 'all';
                  renderNotes();
                },
              },
            },
            '전체 보기',
          ),
        ),
      ),
    );
    return;
  }

  list.replaceChildren(...filtered.map(renderNoteCard));
}

async function confirmDeleteNote(note) {
  if (!state.backend) {
    showToast('아직 연결 준비 중이에요. 잠시 후 다시 시도해 주세요.', 'error');
    return;
  }
  if (!window.confirm('이 메모를 삭제할까요?')) return;
  try {
    await state.backend.deleteNote(note.id);
    clearBackendFailure();
    await recordActivity();
    showToast('메모를 삭제했어요.');
  } catch (error) {
    handleBackendError(error);
    renderNotes();
  }
}

function updateCharCount() {
  const textarea = $('#noteText');
  const counter = $('#noteCharCount');
  if (!textarea || !counter) return;
  const length = textarea.value.length;
  counter.textContent = `${length} / ${MAX_NOTE_LENGTH}`;
  counter.classList.toggle('is-near', length > MAX_NOTE_LENGTH * 0.9);
}

async function handleNoteSubmit(event) {
  event.preventDefault();
  const textarea = $('#noteText');
  const text = textarea.value.trim();

  if (!state.backend) {
    showToast('아직 연결 준비 중이에요. 잠시 후 다시 시도해 주세요.', 'error');
    return;
  }
  if (!state.profile) {
    showToast('먼저 내 피클 프로필을 설정해 주세요.', 'error');
    openProfileDialog();
    return;
  }
  if (!text) {
    markInvalid(textarea);
    showToast('메모 내용을 입력해 주세요.', 'error');
    textarea.focus();
    return;
  }

  const kindInput = $('#noteKind');
  const kind = kindInput && NOTE_KIND[kindInput.value] ? kindInput.value : 'memo';

  try {
    await state.backend.addNote({
      kind,
      text: text.slice(0, MAX_NOTE_LENGTH),
      author: state.profile.name,
      authorId: state.clientId,
      authorOwner: state.profile.owner || '',
      createdAt: state.backend.now(),
    });
    clearBackendFailure();
    await recordActivity();
    textarea.value = '';
    updateCharCount();
    showToast(`${NOTE_KIND[kind].label}를 남겼어요.`);
  } catch (error) {
    handleBackendError(error);
  }
}

/* --------------------------------------------------------------------------
   프로필 다이얼로그
   -------------------------------------------------------------------------- */
function openProfileDialog() {
  const dialog = $('#profileDialog');
  if (!dialog) return;
  const profile = state.profile;
  $('#profileName').value = profile ? profile.name : '';
  $('#profileOwner').value = profile ? profile.owner : '';
  $('#profileTagline').value = profile ? profile.tagline : '';
  const status = profile && STATUS_META[profile.status] ? profile.status : 'idle';
  for (const input of $$('input[name="profileStatus"]')) input.checked = input.value === status;
  if (!dialog.open) dialog.showModal();
  window.setTimeout(() => {
    const nameInput = $('#profileName');
    if (nameInput) nameInput.focus();
  }, 30);
}

async function handleProfileSubmit(event) {
  event.preventDefault();
  const nameInput = $('#profileName');
  const name = nameInput.value.trim();
  if (!name) {
    markInvalid(nameInput);
    showToast('피클 이름을 입력해 주세요.', 'error');
    nameInput.focus();
    return;
  }

  const statusInput = $('input[name="profileStatus"]:checked');
  const nextProfile = normalizeProfile({
    name,
    owner: $('#profileOwner').value,
    tagline: $('#profileTagline').value,
    status: statusInput ? statusInput.value : 'idle',
  });

  state.profile = nextProfile;
  storage.set(LS.profile, JSON.stringify(nextProfile));
  $('#profileDialog').close();

  renderMyProfile();
  renderComposerAs();
  renderPresence();
  renderTasks();

  await pushPresence();
  showToast('프로필을 저장했어요.');
}

/* --------------------------------------------------------------------------
   할 일 다이얼로그
   -------------------------------------------------------------------------- */
function populateAssigneeDatalist(extraName) {
  const datalist = $('#assigneeDatalist');
  if (!datalist) return;
  const names = new Set();
  if (state.profile && state.profile.name) names.add(state.profile.name);
  for (const entry of Object.values(state.presence || {})) {
    if (entry && entry.name) names.add(entry.name);
  }
  if (extraName) names.add(extraName);
  datalist.replaceChildren(
    ...Array.from(names)
      .sort((a, b) => a.localeCompare(b, 'ko'))
      .map((name) => h('option', { value: name })),
  );
}

function openTaskDialog(task = null) {
  if (!state.profile) {
    showToast('먼저 내 피클 프로필을 설정해 주세요.', 'error');
    openProfileDialog();
    return;
  }
  const dialog = $('#taskDialog');
  if (!dialog) return;

  state.editingTaskId = task ? task.id : null;
  $('#taskDialogTitle').textContent = task ? '할 일 수정' : '새 할 일';
  $('#taskDialogDesc').textContent = task
    ? '내용을 고친 뒤 저장하면 이 방의 모든 피클에게 바로 반영돼요.'
    : '이 방의 모든 피클이 함께 보고 처리할 일이에요.';
  $('#taskSubmitBtn').textContent = task ? '저장하기' : '추가하기';
  $('#taskId').value = task ? task.id : '';
  $('#taskTitle').value = task && task.title ? task.title : '';
  $('#taskDetail').value = task && task.detail ? task.detail : '';
  $('#taskStatus').value = task && TASK_STATUS[task.status] ? task.status : 'requested';
  $('#taskPriority').value = task && PRIORITY[task.priority] ? task.priority : 'normal';
  $('#taskAssignee').value = task && task.assignee ? task.assignee : '';
  populateAssigneeDatalist(task && task.assignee ? task.assignee : '');

  if (!dialog.open) dialog.showModal();
  window.setTimeout(() => {
    const titleInput = $('#taskTitle');
    if (titleInput) titleInput.focus();
  }, 30);
}

async function handleTaskSubmit(event) {
  event.preventDefault();
  if (!state.backend) {
    showToast('아직 연결 준비 중이에요. 잠시 후 다시 시도해 주세요.', 'error');
    return;
  }
  const titleInput = $('#taskTitle');
  const title = titleInput.value.trim();
  if (!title) {
    markInvalid(titleInput);
    showToast('할 일 제목을 입력해 주세요.', 'error');
    titleInput.focus();
    return;
  }
  if (!state.profile) {
    showToast('먼저 내 피클 프로필을 설정해 주세요.', 'error');
    $('#taskDialog').close();
    openProfileDialog();
    return;
  }

  const statusValue = $('#taskStatus').value;
  const priorityValue = $('#taskPriority').value;
  const payload = {
    title: title.slice(0, 80),
    detail: $('#taskDetail').value.trim().slice(0, 300),
    status: TASK_STATUS[statusValue] ? statusValue : 'requested',
    priority: PRIORITY[priorityValue] ? priorityValue : 'normal',
    assignee: $('#taskAssignee').value.trim().slice(0, 24),
    updatedAt: state.backend.now(),
  };

  const dialog = $('#taskDialog');
  const editingId = state.editingTaskId;

  if (editingId) {
    if (!state.tasks[editingId]) {
      dialog.close();
      showToast('이미 삭제된 할 일이라 저장할 수 없어요.', 'error');
      renderTasks();
      return;
    }
    try {
      await state.backend.updateTask(editingId, payload);
      clearBackendFailure();
      await recordActivity();
      dialog.close();
      showToast('할 일을 수정했어요.');
    } catch (error) {
      handleBackendError(error);
    }
  } else {
    const now = state.backend.now();
    try {
      await state.backend.addTask({
        ...payload,
        createdBy: state.profile.name,
        createdById: state.clientId,
        createdAt: now,
      });
      clearBackendFailure();
      await recordActivity();
      dialog.close();
      showToast('할 일을 추가했어요.');
    } catch (error) {
      handleBackendError(error);
    }
  }
}

/* --------------------------------------------------------------------------
   방 코드 · 초대 링크
   -------------------------------------------------------------------------- */
function inviteLink() {
  return buildRoomUrl(state.room);
}

function openRoomDialog() {
  const dialog = $('#roomDialog');
  if (!dialog) return;
  $('#roomInput').value = state.room;
  $('#inviteLinkInput').value = inviteLink();
  if (!dialog.open) dialog.showModal();
  window.setTimeout(() => {
    const input = $('#roomInput');
    if (input) {
      input.focus();
      input.select();
    }
  }, 30);
}

async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 아래의 대체 방식 시도 */
  }
  try {
    const helper = document.createElement('textarea');
    helper.value = text;
    helper.setAttribute('readonly', '');
    helper.style.position = 'fixed';
    helper.style.top = '-1000px';
    helper.style.opacity = '0';
    document.body.appendChild(helper);
    helper.select();
    helper.setSelectionRange(0, helper.value.length);
    const ok = document.execCommand('copy');
    helper.remove();
    return ok;
  } catch {
    return false;
  }
}

async function copyInviteLink() {
  const ok = await copyText(inviteLink());
  if (ok) {
    showToast('초대 링크를 복사했어요. 같은 방 코드를 쓰면 실시간으로 함께 볼 수 있어요.');
  } else {
    showToast('복사하지 못했어요. 방 코드 창에서 링크를 직접 복사해 주세요.', 'error');
  }
}

function handleRoomSubmit(event) {
  event.preventDefault();
  const input = $('#roomInput');
  const raw = input.value;
  const code = normalizeRoom(raw);
  if (!code) {
    markInvalid(input);
    showToast('방 코드는 영문·숫자·한글·하이픈(-)·밑줄(_)로 1~32자 입력해 주세요.', 'error');
    input.focus();
    return;
  }
  if (code === state.room) {
    $('#roomDialog').close();
    return;
  }
  storage.set(LS.lastRoom, code);
  window.location.href = buildRoomUrl(code);
}

/* --------------------------------------------------------------------------
   DB 연결 설정 다이얼로그
   -------------------------------------------------------------------------- */
function showDbError(message) {
  const box = $('#dbError');
  if (!box) return;
  box.textContent = message;
  box.hidden = false;
}

function hideDbError() {
  const box = $('#dbError');
  if (!box) return;
  box.hidden = true;
  box.textContent = '';
}

function setBusy(button, busy, busyText) {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.textContent;
    button.textContent = busyText || '처리 중…';
    button.disabled = true;
  } else {
    button.disabled = false;
    if (button.dataset.label) {
      button.textContent = button.dataset.label;
      delete button.dataset.label;
    }
  }
}

function openDbDialog() {
  const dialog = $('#dbDialog');
  if (!dialog) return;
  const config = state.firebaseConfig;
  const summary = $('#dbCurrentSummary');

  if (config && config.databaseURL) {
    summary.replaceChildren(
      h('strong', {}, '현재 상태: Firebase 실시간 모드'),
      h('br'),
      '연결 주소: ',
      h('span', { class: 'db-url' }, config.databaseURL),
      config.projectId ? ` · 프로젝트 ${config.projectId}` : '',
      h('br'),
      '방 코드: ',
      h('strong', {}, state.room),
    );
  } else {
    summary.replaceChildren(
      h('strong', {}, '현재 상태: 로컬 데모 모드'),
      h('br'),
      '이 브라우저(localStorage)에만 저장되고 있어요. Firebase Realtime Database를 연결하면 같은 방 코드를 쓰는 피클끼리 실시간으로 동기화돼요.',
      h('br'),
      '방 코드: ',
      h('strong', {}, state.room),
    );
  }

  const input = $('#dbConfigInput');
  input.value = config && config.databaseURL ? config.databaseURL : '';
  input.classList.remove('is-invalid');
  $('#disconnectDbBtn').hidden = !config;
  hideDbError();
  if (!dialog.open) dialog.showModal();
  window.setTimeout(() => input.focus(), 30);
}

async function handleDbSubmit(event) {
  event.preventDefault();
  hideDbError();
  const input = $('#dbConfigInput');
  const raw = input.value.trim();
  input.classList.remove('is-invalid');

  let config;
  try {
    if (state.firebaseConfig && state.firebaseConfig.apiKey && raw === state.firebaseConfig.databaseURL) {
      /* 미리 채워진 주소를 그대로 저장하면 기존 전체 설정(apiKey 등)을 유지한다. */
      config = state.firebaseConfig;
    } else {
      config = parseFirebaseInput(raw);
    }
  } catch (error) {
    markInvalid(input);
    showDbError(error && error.message ? error.message : '설정을 읽지 못했어요.');
    input.focus();
    return;
  }

  const submitBtn = $('#dbSubmitBtn');
  setBusy(submitBtn, true, '연결 확인 중…');
  try {
    await testFirebaseConnection(config);
  } catch (error) {
    console.error(error);
    const detail = error && error.message ? ` (${error.message})` : '';
    showDbError(
      `Firebase에 연결하지 못했어요. databaseURL과 인터넷 연결, Realtime Database 생성 여부를 확인해 주세요.${detail}`,
    );
    setBusy(submitBtn, false);
    return;
  }

  storage.set(LS.firebaseConfig, JSON.stringify(config));
  setBusy(submitBtn, false);
  $('#dbDialog').close();
  showToast('Firebase 실시간 DB에 연결했어요. 페이지를 새로고침할게요.');
  window.setTimeout(() => window.location.reload(), 350);
}

function handleDisconnectDb() {
  const ok = window.confirm(
    '로컬 데모 모드로 되돌릴까요? 이 브라우저에 저장된 Firebase 설정만 지워지고, Firebase에 있는 데이터는 그대로 남아요.',
  );
  if (!ok) return;
  storage.remove(LS.firebaseConfig);
  window.location.reload();
}

/* --------------------------------------------------------------------------
   구독 · 초기화
   -------------------------------------------------------------------------- */
function attachBackendSubscriptions() {
  const backend = state.backend;
  if (!backend) return;
  backend.subscribeTasks((tasks) => {
    state.tasks = tasks || {};
    renderTasks();
  });
  backend.subscribeNotes((notes) => {
    state.notes = notes || {};
    renderNotes();
  });
  backend.subscribePresence((presence) => {
    state.presence = presence || {};
    renderPresence();
    renderTasks();
  });
  backend.subscribeConnection((connected) => {
    state.connected = Boolean(connected);
    if (backend.kind !== 'firebase') return;
    if (state.connected) {
      setMode('firebase-connected');
    } else if (state.mode === 'firebase-connected') {
      setMode('firebase-disconnected');
    }
  });
}

function renderAll() {
  renderMyProfile();
  renderComposerAs();
  renderPresence();
  renderTasks();
  renderNotes();
}

function bindEvents() {
  const on = (selector, eventName, handler) => {
    const node = $(selector);
    if (node) node.addEventListener(eventName, handler);
  };

  on('#openProfileBtn', 'click', openProfileDialog);
  on('#editProfileBtn', 'click', openProfileDialog);
  on('#openDbSettingsBtn', 'click', openDbDialog);
  on('#modeButton', 'click', openDbDialog);
  on('#roomButton', 'click', openRoomDialog);
  on('#addTaskBtn', 'click', () => openTaskDialog());

  on('#profileForm', 'submit', handleProfileSubmit);
  on('#taskForm', 'submit', handleTaskSubmit);
  on('#noteForm', 'submit', handleNoteSubmit);
  on('#roomForm', 'submit', handleRoomSubmit);
  on('#dbForm', 'submit', handleDbSubmit);

  on('#copyInviteBtn', 'click', copyInviteLink);
  on('#copyInviteBtn2', 'click', copyInviteLink);
  on('#disconnectDbBtn', 'click', handleDisconnectDb);

  on('#taskSearch', 'input', (event) => {
    state.filters.search = event.target.value;
    renderTasks();
  });
  on('#priorityFilter', 'change', (event) => {
    state.filters.priority = event.target.value;
    renderTasks();
  });
  on('#assigneeFilter', 'change', (event) => {
    state.filters.assignee = event.target.value;
    renderTasks();
  });

  on('#noteText', 'input', updateCharCount);
  on('#noteText', 'keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      const form = $('#noteForm');
      if (form && typeof form.requestSubmit === 'function') form.requestSubmit();
    }
  });

  for (const dialog of $$('dialog.dialog')) {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) dialog.close();
    });
    dialog.addEventListener('close', () => {
      for (const input of $$('.is-invalid', dialog)) input.classList.remove('is-invalid');
      if (dialog.id === 'dbDialog') hideDbError();
    });
  }

  for (const button of $$('[data-close-dialog]')) {
    button.addEventListener('click', () => {
      const dialog = button.closest('dialog');
      if (dialog) dialog.close();
    });
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (state.backend && state.profile && state.presenceStarted) {
      Promise.resolve(state.backend.heartbeat()).catch(() => {});
    }
    refreshRelativeTimes();
  });

  window.addEventListener('pagehide', () => {
    const backend = state.backend;
    if (backend && state.profile) {
      try {
        Promise.resolve(backend.stopPresence()).catch(() => {});
      } catch {
        /* ignore */
      }
    }
    state.presenceStarted = false;
  });

  window.addEventListener('pageshow', (event) => {
    if (event.persisted && state.profile) {
      pushPresence();
      renderAll();
    }
  });
}

async function init() {
  state.room = resolveInitialRoom();
  storage.set(LS.lastRoom, state.room);
  state.clientId = getOrCreateClientId();
  state.profile = loadProfile();
  state.firebaseConfig = loadFirebaseConfig();

  const roomLabel = $('#roomCodeLabel');
  if (roomLabel) roomLabel.textContent = state.room;
  document.title = `합동 비서실 (${state.room}) · Pickle Joint Office`;

  bindEvents();
  setMode(state.firebaseConfig ? 'firebase-connecting' : 'demo');
  renderAll();

  if (state.firebaseConfig) {
    try {
      state.backend = await createFirebaseBackend(state.firebaseConfig, state.room, state.clientId);
      attachBackendSubscriptions();
      window.setTimeout(() => {
        if (state.mode === 'firebase-connecting') setMode('firebase-disconnected');
      }, 8000);
    } catch (error) {
      console.error('Firebase 초기화 실패', error);
      state.firebaseInitError = error && error.message ? error.message : String(error);
      state.backend = new LocalBackend(state.room, state.clientId);
      attachBackendSubscriptions();
      setMode('demo-fallback');
    }
  } else {
    state.backend = new LocalBackend(state.room, state.clientId);
    attachBackendSubscriptions();
    setMode('demo');
  }

  if (state.profile) await pushPresence();

  window.setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (state.backend && state.profile && state.presenceStarted) {
      Promise.resolve(state.backend.heartbeat()).catch(() => {});
    }
  }, HEARTBEAT_MS);

  window.setInterval(() => {
    if (document.visibilityState === 'visible') refreshRelativeTimes();
  }, 30_000);

  renderAll();
}

init().catch((error) => {
  console.error('초기화 오류', error);
  try {
    showToast('페이지를 준비하지 못했어요. 새로고침해 주세요.', 'error');
  } catch {
    /* ignore */
  }
});
