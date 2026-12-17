/* ==========================================================================
   합동 비서실 · Pickle Joint Office — app.js
   - 순수 ES Module (빌드 도구 없음)
   - "피클 · 제미나이 · 지피티 · 클로드 · 퍼플렉시티 · 뮤즈(+커스텀)"에게
     한 번에 지시하고, 8개 AI 슬롯의 상태·답변을 실시간으로 비교
   - Firebase Realtime Database(Web v10 modular SDK, CDN) 연동
   - Firebase 설정이 없으면 localStorage 기반 '로컬 데모 모드'로 동작
   ========================================================================== */

const FIREBASE_VERSION = '10.14.1';
const FIREBASE_CDN = `https://www.gstatic.com/firebasejs/${FIREBASE_VERSION}`;
const DEFAULT_ROOM = 'office';
const HEARTBEAT_MS = 30_000;
const PRESENCE_STALE_MS = 150_000;
const MAX_INSTRUCTION_LENGTH = 2000;
const MAX_ANSWER_LENGTH = 4000;
const MAX_NOTE_LENGTH = 1000;
const MAX_MEMBERS = 12;

/* 제미나이 · 그록 답변을 대신 불러 주는 Cloudflare Worker 중계 서버 */
const AI_RELAY_URL = 'https://pickle-office.window0161.workers.dev';
const AI_RELAY_TIMEOUT_MS = 60_000;

/* 중계 서버로 자동 답변을 받는 무료 AI (멤버 id = provider 이름) */
const AI_RELAY_PROVIDERS = {
  gemini: { memberId: 'gemini', provider: 'gemini', name: '제미나이', emoji: '✨' },
  groq: { memberId: 'groq', provider: 'groq', name: '그록', emoji: '⚡' },
  openrouter: { memberId: 'openrouter', provider: 'openrouter', name: '오픈라우터', emoji: '🌐' },
};
const AI_RELAY_MEMBER_IDS = Object.keys(AI_RELAY_PROVIDERS);

const LS = {
  profile: 'pickle-office:profile:v1',
  firebaseConfig: 'pickle-office:firebase-config:v1',
  firebaseLocalOnly: 'pickle-office:firebase-local-only:v1',
  clientId: 'pickle-office:client-id:v1',
  lastRoom: 'pickle-office:last-room:v1',
  targetsPrefix: 'pickle-office:targets:v1:',
  demoPrefix: 'pickle-office:demo:v1:',
};

/* --------------------------------------------------------------------------
   기본 실시간 DB (합동 비서실 공용 Firebase Realtime Database)
   - 사용자가 DB 설정을 따로 넣지 않아도 페이지를 열자마자 실시간 모드로 연결된다.
   - DB 설정 모달에서 다른 주소를 저장하거나 '로컬 데모로 되돌리기'를 고르면
     그 선택이 우선한다. (LOCAL_ONLY 플래그가 있으면 기본 DB도 쓰지 않는다)
   -------------------------------------------------------------------------- */
const DEFAULT_FIREBASE_CONFIG = {
  databaseURL: 'https://pickle-office-85755-default-rtdb.firebaseio.com',
};
const LOCAL_ONLY_FLAG = '1';

/* --------------------------------------------------------------------------
   AI 멤버 정의 (기본 8개 + 방에서 추가하는 커스텀 멤버)
   -------------------------------------------------------------------------- */
/* 자동 답변 AI(피클·제미나이·그록·오픈라우터)를 항상 1~4번으로 먼저 보여 주고,
   수동 복사·붙여넣기 AI(지피티·클로드·퍼플렉시티·뮤즈)가 5~8번으로 뒤를 잇는다.
   auto 값이 있으면 칩·카드·비교 슬롯에 '⚡ 자동' 배지가 붙는다. */
const AI_MEMBERS = [
  { id: 'pickle', name: '피클', emoji: '🥒', color: '#34d399', soft: '#0e3328', defaultRole: '비서실장 · 종합 정리', auto: '1분마다 자동 답변' },
  { id: 'gemini', name: '제미나이', emoji: '✨', color: '#7c9cff', soft: '#16203a', defaultRole: '리서치 · 정보 조사', auto: '자동 중계 · Google 검색' },
  { id: 'groq', name: '그록', emoji: '⚡', color: '#f97316', soft: '#331d0f', defaultRole: '초고속 무료 AI · 브레인스토밍', auto: '자동 중계 · 무료 초고속' },
  { id: 'openrouter', name: '오픈라우터', emoji: '🌐', color: '#a78bfa', soft: '#241a3d', defaultRole: '무료 다중 AI · 심층 분석', auto: '자동 중계 · 무료 :free 모델' },
  { id: 'gpt', name: '지피티', emoji: '🤖', color: '#2dd4bf', soft: '#0f2f2c', defaultRole: '기획 · 글쓰기' },
  { id: 'claude', name: '클로드', emoji: '🟠', color: '#f59e6b', soft: '#33201a', defaultRole: '분석 · 검토' },
  { id: 'perplexity', name: '퍼플렉시티', emoji: '🧭', color: '#38bdf8', soft: '#102a3a', defaultRole: '실시간 검색 · 출처 정리' },
  { id: 'muse', name: '뮤즈', emoji: '🎨', color: '#d98bf5', soft: '#2c1b33', defaultRole: '창작 · 아이디어' },
];
const BUILTIN_IDS = new Set(AI_MEMBERS.map((member) => member.id));
const AUTO_MEMBER_IDS = AI_MEMBERS.filter((member) => member.auto).map((member) => member.id);
/* 처음 열었을 때 기본으로 체크되는 지시 대상 — 자동 답변 AI 4개 (수동 AI는 사용자가 직접 고른다) */
const DEFAULT_TARGET_IDS = ['pickle', 'gemini', 'groq', 'openrouter'];
const CUSTOM_MEMBER_COLOR = '#d9b56a';
const CUSTOM_MEMBER_SOFT = '#2a2618';

/* --------------------------------------------------------------------------
   상태 메타
   -------------------------------------------------------------------------- */
/* 접속한 피클(사람)의 상태 */
const STATUS_META = {
  idle: { label: '대기중' },
  working: { label: '작업중' },
  resting: { label: '휴식' },
};

/* AI 슬롯(지시별 응답)의 상태 */
const MEMBER_STATUS = {
  idle: { label: '대기중', cls: 'mstatus-idle' },
  working: { label: '작업중', cls: 'mstatus-working' },
  done: { label: '답변완료', cls: 'mstatus-done' },
};

const NOTE_KIND = {
  memo: { label: '메모' },
  notice: { label: '공지' },
  brief: { label: '브리핑' },
};

const MODE_META = {
  demo: { label: '로컬 데모 모드', short: '데모', cls: 'mode-demo' },
  'demo-fallback': { label: '데모 모드 · DB 연결 실패', short: '데모', cls: 'mode-error' },
  'firebase-connecting': { label: '실시간 연결 중…', short: '연결 중', cls: 'mode-connecting' },
  'firebase-connected': { label: '실시간 연결됨', short: '연결', cls: 'mode-online' },
  'firebase-disconnected': { label: '연결 대기 중…', short: '대기', cls: 'mode-offline' },
};

/* 지시 기록 페이지당 건수 */
const HISTORY_PAGE_SIZE = 10;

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
    } else if (
      key === 'required' ||
      key === 'disabled' ||
      key === 'hidden' ||
      key === 'selected' ||
      key === 'readonly' ||
      key === 'checked'
    ) {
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

function memberStyle(member) {
  return { '--member-color': member.color || CUSTOM_MEMBER_COLOR, '--member-soft': member.soft || CUSTOM_MEMBER_SOFT };
}

/** 자동 답변 AI(피클·제미나이·그록) 표시용 '⚡ 자동' 배지 */
function autoBadgeNode(member, extraClass = '') {
  if (!member || !member.auto) return null;
  return h(
    'span',
    {
      class: `auto-badge ${extraClass}`.trim(),
      title: `자동 답변 AI · ${member.auto}`,
    },
    '⚡ 자동',
  );
}

function excerpt(text, max = 120) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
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

function timeNode(timestamp, cls = '') {
  const ts = Number(timestamp);
  const valid = Number.isFinite(ts) && ts > 0;
  return h(
    'time',
    {
      class: cls || undefined,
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

function hasSavedFirebaseConfig() {
  return Boolean(storage.get(LS.firebaseConfig));
}

function isLocalOnlyChosen() {
  return storage.get(LS.firebaseLocalOnly) === LOCAL_ONLY_FLAG;
}

/**
 * 사용자가 저장한 설정 → (없으면) 기본 DB 순으로 고른다.
 * '로컬 데모로 되돌리기'를 누른 브라우저에서는 기본 DB로도 연결하지 않는다.
 */
function loadFirebaseConfig() {
  const raw = storage.get(LS.firebaseConfig);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.databaseURL === 'string' && parsed.databaseURL.trim()) {
        return cleanFirebaseConfig(parsed);
      }
    } catch {
      /* 저장값이 깨졌으면 아래 기본 설정 판단으로 넘어간다 */
    }
  }
  if (isLocalOnlyChosen()) return null;
  return cleanFirebaseConfig(DEFAULT_FIREBASE_CONFIG);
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
  instructions: {}, // instructionId -> { id, text, targets, createdBy, createdAt }
  responses: {}, // instructionId -> { memberId -> { status, answer, updatedAt, updatedBy } }
  members: {}, // memberId -> { role?, enabled?, custom?, name?, emoji?, createdAt? }
  notes: {},
  presence: {},
  targets: {}, // compose 대상 선택 (명시적으로 false가 아니면 선택 상태)
  selectedInstructionId: null,
  sceneSelectedMemberId: null, // 3D 씬에서 선택한 AI
  compareHighlightId: null, // 답변 비교 보드에서 강조할 AI
  compareFilter: 'all', // 'all' | 'answered'
  compareLarge: false, // 답변 크게 보기
  sendStatus: null, // 방금 보낸 지시의 진행 표시 { instructionId, total, completedAt }
  crossReview: null, // 🤝 AI 상호검증 진행 중인 지시 id (동시 실행 방지)
  answerWatch: new Set(), // 이번 접속에서 보낸 지시 — 답변이 도착하면 바로 보기 토스트를 띄운다
  memberDialog: { memberId: null, instructionId: null },
  feedFilter: 'all',
  historyPage: 1, // 지시 기록 페이지 (1 = 최신 10개)
  historySelectionId: null, // 페이지를 따라가야 하는 선택 지시
  historyTotalSeen: 0,
  backend: null,
  mode: 'demo',
  firebaseConfig: null,
  firebaseIsDefault: false,
  firebaseInitError: null,
  backendFailure: null,
  connected: false,
  presenceStarted: false,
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
    this.listeners = {
      instructions: new Set(),
      responses: new Set(),
      members: new Set(),
      notes: new Set(),
      presence: new Set(),
    };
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
        const obj = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
        return {
          instructions: obj(parsed && parsed.instructions),
          responses: obj(parsed && parsed.responses),
          members: obj(parsed && parsed.members),
          notes: obj(parsed && parsed.notes),
          presence: obj(parsed && parsed.presence),
        };
      } catch {
        /* 손상된 저장값은 빈 방으로 취급 */
      }
    }
    return { instructions: {}, responses: {}, members: {}, notes: {}, presence: {} };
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
    this._emit('instructions', { ...data.instructions });
    this._emit('responses', { ...data.responses });
    this._emit('members', { ...data.members });
    this._emit('notes', { ...data.notes });
    this._emit('presence', this._livePresence(data.presence));
  }

  subscribeInstructions(callback) {
    this.listeners.instructions.add(callback);
    callback({ ...this._read().instructions });
    return () => this.listeners.instructions.delete(callback);
  }

  subscribeResponses(callback) {
    this.listeners.responses.add(callback);
    callback({ ...this._read().responses });
    return () => this.listeners.responses.delete(callback);
  }

  subscribeMembers(callback) {
    this.listeners.members.add(callback);
    callback({ ...this._read().members });
    return () => this.listeners.members.delete(callback);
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

  async addInstruction(data) {
    const store = this._read();
    const id = `i${newId()}`;
    store.instructions[id] = { ...data, id };
    this._write(store);
    this._emit('instructions', { ...store.instructions });
    return id;
  }

  async deleteInstruction(id) {
    const store = this._read();
    if (store.instructions[id] || store.responses[id]) {
      delete store.instructions[id];
      delete store.responses[id];
      this._write(store);
      this._emit('instructions', { ...store.instructions });
      this._emit('responses', { ...store.responses });
    }
  }

  async setResponse(instructionId, memberId, patch) {
    const store = this._read();
    const bucket =
      store.responses[instructionId] && typeof store.responses[instructionId] === 'object'
        ? store.responses[instructionId]
        : {};
    const previous = bucket[memberId] && typeof bucket[memberId] === 'object' ? bucket[memberId] : {};
    bucket[memberId] = { ...previous, ...patch };
    store.responses[instructionId] = bucket;
    this._write(store);
    this._emit('responses', { ...store.responses });
  }

  async updateMember(memberId, patch) {
    const store = this._read();
    const previous = store.members[memberId] && typeof store.members[memberId] === 'object' ? store.members[memberId] : {};
    store.members[memberId] = { ...previous, ...patch, updatedAt: Date.now() };
    this._write(store);
    this._emit('members', { ...store.members });
  }

  async addCustomMember({ name, emoji, role }) {
    const store = this._read();
    const id = `c${newId()}`;
    const now = Date.now();
    store.members[id] = {
      custom: true,
      name,
      emoji,
      role,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
    this._write(store);
    this._emit('members', { ...store.members });
    return id;
  }

  async deleteCustomMember(memberId) {
    const store = this._read();
    if (store.members[memberId]) {
      delete store.members[memberId];
      this._write(store);
      this._emit('members', { ...store.members });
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
   구조:
     rooms/{roomCode}/instructions/{instructionId}
     rooms/{roomCode}/responses/{instructionId}/{memberId}
     rooms/{roomCode}/members/{memberId}        (역할 · 켜짐/꺼짐 · 커스텀 멤버)
     rooms/{roomCode}/notes/{noteId}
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

  subscribeInstructions(callback) {
    return this.rtdb.onValue(
      this._roomRef('instructions'),
      (snapshot) => callback(snapshot.val() || {}),
      (error) => this._onSubscriptionError(error),
    );
  }

  subscribeResponses(callback) {
    return this.rtdb.onValue(
      this._roomRef('responses'),
      (snapshot) => callback(snapshot.val() || {}),
      (error) => this._onSubscriptionError(error),
    );
  }

  subscribeMembers(callback) {
    return this.rtdb.onValue(
      this._roomRef('members'),
      (snapshot) => callback(snapshot.val() || {}),
      (error) => this._onSubscriptionError(error),
    );
  }

  subscribeNotes(callback) {
    return this.rtdb.onValue(
      this._roomRef('notes'),
      (snapshot) => callback(snapshot.val() || {}),
      (error) => this._onSubscriptionError(error),
    );
  }

  subscribePresence(callback) {
    return this.rtdb.onValue(
      this._roomRef('presence'),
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

  async addInstruction(data) {
    const listRef = this._roomRef('instructions');
    const itemRef = this.rtdb.push(listRef);
    const id = itemRef.key;
    await this.rtdb.set(itemRef, { ...data, id });
    return id;
  }

  async deleteInstruction(id) {
    await this.rtdb.update(this._roomRef(), {
      [`instructions/${id}`]: null,
      [`responses/${id}`]: null,
    });
  }

  async setResponse(instructionId, memberId, patch) {
    await this.rtdb.update(this._roomRef(`responses/${instructionId}/${memberId}`), patch);
  }

  async updateMember(memberId, patch) {
    await this.rtdb.update(this._roomRef(`members/${memberId}`), { ...patch, updatedAt: this.now() });
  }

  async addCustomMember({ name, emoji, role }) {
    const listRef = this._roomRef('members');
    const itemRef = this.rtdb.push(listRef);
    const id = `c${itemRef.key}`;
    const now = this.now();
    await this.rtdb.set(this._roomRef(`members/${id}`), {
      custom: true,
      name,
      emoji,
      role,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    });
    return id;
  }

  async deleteCustomMember(memberId) {
    await this.rtdb.remove(this._roomRef(`members/${memberId}`));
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
  if (badge) {
    badge.className = `mode-badge ${meta.cls}`;
    badge.setAttribute('aria-label', `${meta.label} · DB 설정 열기`);
  }
  const label = $('#modeLabel');
  if (label) label.textContent = meta.label;
  const labelShort = $('#modeLabelShort');
  if (labelShort) labelShort.textContent = meta.short || meta.label;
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
            storage.set(LS.firebaseLocalOnly, LOCAL_ONLY_FLAG);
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
        '예요. 이 브라우저(localStorage)에만 저장되고 다른 피클과는 공유되지 않아요. Firebase를 연결하면 같은 방 코드를 쓰는 피클끼리 지시·답변·메모가 실시간으로 동기화돼요.',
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

function showToast(message, type = 'info', options = {}) {
  const stack = $('#toastStack');
  if (!stack) return;
  while (stack.children.length >= 3) stack.firstElementChild.remove();
  const toast = h(
    'div',
    { class: `toast${type === 'error' ? ' is-error' : ''}${options.action ? ' has-action' : ''}` },
    h('span', { class: 'toast-text' }, message),
  );
  if (type === 'error') toast.setAttribute('role', 'alert');

  let timer = null;
  const dismiss = () => {
    if (timer) window.clearTimeout(timer);
    toast.classList.add('is-leaving');
    window.setTimeout(() => toast.remove(), 220);
  };

  if (options.action && typeof options.action.onClick === 'function') {
    toast.appendChild(
      h(
        'button',
        {
          type: 'button',
          class: 'toast-action',
          on: {
            click: () => {
              dismiss();
              options.action.onClick();
            },
          },
        },
        options.action.label || '보기',
      ),
    );
  }

  stack.appendChild(toast);
  timer = window.setTimeout(dismiss, options.duration || (options.action ? 11_000 : 2800));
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
   프로필 · 접속자(참여 피클) 현황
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

function updateUtilityProfileSummary() {
  const node = $('#utilityProfileSummary');
  if (!node) return;
  const profile = state.profile;
  node.textContent = profile
    ? `${profile.name}${profile.owner ? ` · 담당 ${profile.owner}` : ''}`
    : '프로필 미설정';
  node.classList.toggle('is-empty', !profile);
}

function renderMyProfile() {
  updateUtilityProfileSummary();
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
        h('p', {}, '피클 이름과 담당자를 정하면 이 사무실의 참여 현황에 내가 나타나고, 지시와 메모에 보낸 사람 이름이 남아요.'),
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
  const utilityCount = $('#utilityPresenceCount');
  if (utilityCount) utilityCount.textContent = String(entries.length);

  if (entries.length === 0) {
    list.replaceChildren(
      h(
        'li',
        { class: 'presence-empty' },
        '아직 이 사무실에 접속 중인 피클이 보이지 않아요. 내 프로필을 설정하면 여기에 내가 표시돼요.',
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
  const profile = state.profile;
  const broadcast = $('#broadcastAs');
  if (broadcast) {
    broadcast.textContent = profile
      ? `보낸 사람: ${profile.name}${profile.owner ? ` · 담당 ${profile.owner}` : ''}`
      : '프로필을 설정하면 보낸 사람 이름이 남아요';
  }
  const noteNode = $('#noteComposerAs');
  if (noteNode) {
    noteNode.textContent = profile
      ? `${profile.name}${profile.owner ? ` · 담당 ${profile.owner}` : ''} 이름으로 남겨져요`
      : '프로필을 설정하면 내 이름으로 남겨져요';
  }
}

/* --------------------------------------------------------------------------
   AI 멤버 목록 · 지시 · 응답 도우미
   -------------------------------------------------------------------------- */
function getRoster() {
  const membersNode = state.members && typeof state.members === 'object' ? state.members : {};

  const builtIns = AI_MEMBERS.map((member) => {
    const meta = membersNode[member.id] && typeof membersNode[member.id] === 'object' ? membersNode[member.id] : {};
    const storedRole = typeof meta.role === 'string' ? meta.role.trim() : '';
    return {
      ...member,
      custom: false,
      role: storedRole || member.defaultRole,
      enabled: meta.enabled !== false,
    };
  });

  const customs = Object.entries(membersNode)
    .filter(
      ([id, meta]) =>
        !BUILTIN_IDS.has(id) &&
        meta &&
        typeof meta === 'object' &&
        meta.custom === true &&
        typeof meta.name === 'string' &&
        meta.name.trim(),
    )
    .map(([id, meta]) => {
      const emojiText = typeof meta.emoji === 'string' ? meta.emoji.trim() : '';
      return {
        id,
        name: meta.name.trim().slice(0, 20),
        emoji: emojiText ? Array.from(emojiText)[0] : '🤖',
        color: CUSTOM_MEMBER_COLOR,
        soft: CUSTOM_MEMBER_SOFT,
        defaultRole: '커스텀 AI',
        role: (typeof meta.role === 'string' && meta.role.trim()) || '커스텀 AI',
        custom: true,
        enabled: meta.enabled !== false,
        createdAt: Number(meta.createdAt || 0),
      };
    })
    .sort((a, b) => a.createdAt - b.createdAt);

  return [...builtIns, ...customs];
}

function getActiveRoster() {
  return getRoster().filter((member) => member.enabled);
}

function getMemberById(id) {
  return getRoster().find((member) => member.id === id) || null;
}

function instructionList() {
  return Object.entries(state.instructions || {})
    .filter(([, ins]) => ins && typeof ins === 'object' && typeof ins.text === 'string' && ins.text.trim())
    .map(([id, ins]) => ({ ...ins, id }));
}

function sortInstructionsDesc(list) {
  return [...list].sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
}

function getInstructionById(id) {
  if (!id) return null;
  return instructionList().find((ins) => ins.id === id) || null;
}

function targetsOf(instruction) {
  const targets = instruction && instruction.targets;
  if (!targets || typeof targets !== 'object') return [];
  /* 꺼 둔 멤버는 대상 목록·답변 비교·통계 어디에도 나오지 않는다 (다시 켜면 그대로 돌아온다) */
  return getActiveRoster().filter((member) => Boolean(targets[member.id]));
}

function getResponse(instructionId, memberId) {
  const bucket = state.responses ? state.responses[instructionId] : null;
  if (!bucket || typeof bucket !== 'object') return null;
  const response = bucket[memberId];
  return response && typeof response === 'object' ? response : null;
}

function getLatestInstructionForMember(memberId) {
  return (
    sortInstructionsDesc(instructionList()).find((ins) => ins.targets && typeof ins.targets === 'object' && ins.targets[memberId]) ||
    null
  );
}

function getMemberSummary(memberId) {
  const latest = getLatestInstructionForMember(memberId);
  const response = latest ? getResponse(latest.id, memberId) : null;
  const status = response && MEMBER_STATUS[response.status] ? response.status : 'idle';
  return { latest, response, status };
}

function responseStats(instruction) {
  const targets = targetsOf(instruction);
  let done = 0;
  let working = 0;
  for (const member of targets) {
    const response = getResponse(instruction.id, member.id);
    if (response && response.status === 'done') done += 1;
    else if (response && response.status === 'working') working += 1;
  }
  return { total: targets.length, done, working };
}

function buildMemberPrompt(instruction, member) {
  return [
    '[합동 비서실 지시]',
    instruction.text,
    '',
    `[담당 AI] ${member.name}${member.emoji ? ` ${member.emoji}` : ''} — ${member.role}`,
    '위 지시를 맡은 역할에 맞게 처리하고, 결과를 간결하게 정리해 주세요.',
  ].join('\n');
}

/* 대상 AI 중 실제 답변이 도착한 수 (상태가 아닌 답변 내용 기준) */
function answeredStats(instruction) {
  const targets = targetsOf(instruction);
  let answered = 0;
  for (const member of targets) {
    const response = getResponse(instruction.id, member.id);
    if (response && typeof response.answer === 'string' && response.answer.trim()) answered += 1;
  }
  return { total: targets.length, answered };
}

function answersOf(instruction) {
  if (!instruction) return [];
  const out = [];
  for (const member of targetsOf(instruction)) {
    const response = getResponse(instruction.id, member.id);
    const answer = response && typeof response.answer === 'string' ? response.answer.trim() : '';
    if (answer) out.push({ member, answer });
  }
  return out;
}

async function copyAllAnswers() {
  const instruction = state.selectedInstructionId ? getInstructionById(state.selectedInstructionId) : null;
  if (!instruction) {
    showToast('먼저 지시를 하나 골라 주세요.', 'error');
    return;
  }
  const answers = answersOf(instruction);
  if (answers.length === 0) {
    showToast('아직 도착한 답변이 없어요. 답변이 오면 다시 눌러 주세요.', 'error');
    return;
  }
  const lines = [
    '📌 지시',
    instruction.text,
    `🗓️ ${absoluteTime(instruction.createdAt)} · 답변 ${answers.length}개`,
    '',
  ];
  answers.forEach(({ member, answer }, index) => {
    lines.push(`— ${index + 1}. ${member.emoji} ${member.name}${member.role ? ` (${member.role})` : ''} —`);
    lines.push(answer);
    lines.push('');
  });
  const ok = await copyText(lines.join('\n').trim());
  if (ok) {
    showToast(`답변 ${answers.length}개를 이름과 함께 복사했어요.`);
  } else {
    showToast('복사하지 못했어요. 브라우저 권한을 확인해 주세요.', 'error');
  }
}

async function copyInstructionText(instructionId) {
  const instruction = instructionId ? getInstructionById(instructionId) : null;
  if (!instruction) {
    showToast('복사할 지시가 없어요.', 'error');
    return false;
  }
  const ok = await copyText(instruction.text);
  if (ok) {
    showToast('지시문을 복사했어요. 각 AI 창에 붙여넣어 보세요.');
  } else {
    showToast('복사하지 못했어요. 지시문을 직접 선택해 복사해 주세요.', 'error');
  }
  return ok;
}

async function copyMemberPrompt(memberId, instructionId = null) {
  const member = getMemberById(memberId);
  if (!member) return false;
  let instruction = instructionId ? getInstructionById(instructionId) : null;
  if (!instruction) instruction = getLatestInstructionForMember(memberId);
  if (!instruction) {
    showToast('복사할 지시가 아직 없어요.', 'error');
    return false;
  }
  const ok = await copyText(buildMemberPrompt(instruction, member));
  if (ok) {
    showToast(`${member.name}에 붙여넣을 지시문을 복사했어요. AI 창에 붙여넣고 결과를 다시 답변으로 남겨 주세요.`);
  } else {
    showToast('복사하지 못했어요. 지시문을 직접 복사해 주세요.', 'error');
  }
  return ok;
}

/* --------------------------------------------------------------------------
   통합 지시창 (대상 선택 · 브로드캐스트)
   -------------------------------------------------------------------------- */
function isTargetChecked(memberId) {
  /* 사용자가 직접 켜고 끈 값이 있으면 그것을 따르고,
     아직 고른 적이 없으면 자동 답변 AI 4개만 기본 선택한다. */
  const chosen = state.targets[memberId];
  if (chosen !== undefined) return chosen !== false;
  return DEFAULT_TARGET_IDS.includes(memberId);
}

/* 방마다 마지막으로 고른 지시 대상을 기억한다 (없으면 자동 AI 4개 기본) */
function loadTargets(room) {
  try {
    const raw = storage.get(LS.targetsPrefix + room);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result = {};
    for (const [memberId, value] of Object.entries(parsed)) result[memberId] = Boolean(value);
    return result;
  } catch (error) {
    return {};
  }
}

function saveTargets() {
  try {
    storage.set(LS.targetsPrefix + state.room, JSON.stringify(state.targets));
  } catch (error) {
    /* 저장이 막혀 있으면 이번 화면에서만 유지 */
  }
}

function syncTargetControls() {
  const active = getActiveRoster();
  const count = active.filter((member) => isTargetChecked(member.id)).length;

  const selectAll = $('#selectAllTargets');
  if (selectAll) {
    selectAll.checked = active.length > 0 && count === active.length;
    selectAll.indeterminate = count > 0 && count < active.length;
    selectAll.disabled = active.length === 0;
  }

  const button = $('#broadcastSubmitBtn');
  if (button) {
    if (active.length === 0) button.textContent = '켜진 AI 멤버가 없어요';
    else if (count === 0) button.textContent = '지시 보내기 · 대상 선택';
    else button.textContent = `지시 보내기 · ${count}개 AI`;
  }
}

function renderTargetPicks() {
  const host = $('#targetPicks');
  if (!host) return;
  const active = getActiveRoster();
  if (active.length === 0) {
    host.replaceChildren(
      h('span', { class: 'target-empty' }, '켜진 AI 멤버가 없어요. 위 ‘멤버 관리’에서 멤버를 켜 주세요.'),
    );
    syncTargetControls();
    return;
  }
  host.replaceChildren(
    ...active.map((member) => {
      const input = h('input', {
        type: 'checkbox',
        value: member.id,
        checked: isTargetChecked(member.id),
        on: {
          change: (event) => {
            state.targets[member.id] = event.target.checked;
            saveTargets();
            syncTargetControls();
          },
        },
      });
      const autoNote = member.auto ? ` · ⚡ 자동 (${member.auto})` : ' · 수동 복사·붙여넣기';
      return h(
        'label',
        {
          class: `target-pick${member.auto ? ' is-auto' : ''}`,
          style: memberStyle(member),
          title: `${member.name} · ${member.role}${autoNote}`,
        },
        input,
        h(
          'span',
          { class: 'target-pick-face' },
          h('span', { class: 'tp-emoji', 'aria-hidden': 'true' }, member.emoji),
          member.name,
          autoBadgeNode(member, 'tp-auto'),
        ),
      );
    }),
  );
  syncTargetControls();
}

function updateInstructionCharCount() {
  const textarea = $('#instructionText');
  const counter = $('#instructionCharCount');
  if (!textarea || !counter) return;
  const length = textarea.value.length;
  counter.textContent = `${length} / ${MAX_INSTRUCTION_LENGTH}`;
  counter.classList.toggle('is-near', length > MAX_INSTRUCTION_LENGTH * 0.9);
}

/* --------------------------------------------------------------------------
   원터치 질문 템플릿 (모바일에서 타이핑을 줄여 주는 칩)
   -------------------------------------------------------------------------- */
const PROMPT_TEMPLATES = {
  stock: {
    text: [
      '아래 종목을 분석해 줘.',
      '- 종목명: ',
      '- 기간/차트: ',
      '',
      '핵심 지지·저항, 단기 시나리오 3가지, 리스크 한 줄을 정리해 줘.',
    ].join('\n'),
    caret: '- 종목명: ',
  },
  compare: {
    text: [
      '아래 두 가지를 장단점 각 3줄로 비교해 줘.',
      'A) ',
      'B) ',
      '',
      '마지막에 한 줄 추천과 그 이유를 붙여 줘.',
    ].join('\n'),
    caret: 'A) ',
  },
  idea: {
    text: [
      '아이디어 회의를 도와줘.',
      '- 주제: ',
      '- 조건: ',
      '',
      '서로 다른 관점의 아이디어 5개와 각 1줄 근거를 제안해 줘.',
    ].join('\n'),
    caret: '- 주제: ',
  },
  todo: {
    text: [
      '오늘 할 일과 일정을 정리해 줘.',
      '- 고정 일정: ',
      '- 해야 할 일: ',
      '',
      '우선순위 순으로 시간 배분까지 제안해 줘.',
    ].join('\n'),
    caret: '- 고정 일정: ',
  },
};

/* 템플릿을 입력창에 채우고, 첫 빈칸에 커서를 놓아 바로 이어 쓸 수 있게 한다 */
function insertPromptTemplate(key) {
  const template = PROMPT_TEMPLATES[key];
  const textarea = $('#instructionText');
  if (!template || !textarea) return;
  const current = textarea.value;
  const base = current.trim() ? `${current.replace(/\s+$/, '')}\n\n` : '';
  let next = `${base}${template.text}`;
  if (next.length > MAX_INSTRUCTION_LENGTH) next = next.slice(0, MAX_INSTRUCTION_LENGTH);
  textarea.value = next;
  updateInstructionCharCount();
  textarea.classList.remove('is-invalid');
  try {
    textarea.focus({ preventScroll: true });
  } catch (error) {
    textarea.focus();
  }
  const caretIndex = next.lastIndexOf(template.caret);
  const caret = caretIndex >= 0 ? caretIndex + template.caret.length : next.length;
  try {
    textarea.setSelectionRange(caret, caret);
  } catch (error) {
    /* ignore */
  }
  textarea.scrollTop = textarea.scrollHeight;
}

/* --------------------------------------------------------------------------
   전송 직후 진행 표시 — "질문 전송됨 · 답변 기다리는 중" 바
   -------------------------------------------------------------------------- */
let sendStatusHideTimer = null;

function scheduleSendStatusHide(delayMs, instructionId) {
  if (sendStatusHideTimer) window.clearTimeout(sendStatusHideTimer);
  sendStatusHideTimer = window.setTimeout(() => {
    sendStatusHideTimer = null;
    if (state.sendStatus && state.sendStatus.instructionId === instructionId) {
      state.sendStatus = null;
      renderSendStatus();
    }
  }, delayMs);
}

function latestAnsweredMemberId(instruction) {
  if (!instruction) return null;
  let best = null;
  for (const member of targetsOf(instruction)) {
    const response = getResponse(instruction.id, member.id);
    const answer = response && typeof response.answer === 'string' ? response.answer.trim() : '';
    if (!answer) continue;
    const at = (response && response.updatedAt) || 0;
    if (!best || at >= best.at) best = { id: member.id, at };
  }
  return best ? best.id : null;
}

function renderSendStatus() {
  const bar = $('#sendStatus');
  if (!bar) return;
  const info = state.sendStatus;
  const instruction = info ? getInstructionById(info.instructionId) : null;
  const active = Boolean(info && instruction && state.selectedInstructionId === instruction.id);
  if (!active) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  const stats = answeredStats(instruction);
  const done = stats.answered;
  const total = stats.total;
  const finished = total > 0 && done >= total;
  bar.classList.toggle('is-done', finished);
  bar.classList.toggle('is-waiting', !finished);

  const text = $('#sendStatusText');
  if (text) {
    text.textContent = finished
      ? `✅ 답변 ${done}/${total} 모두 도착했어요`
      : done > 0
        ? `✨ 질문 전송됨 · 답변 도착 ${done}/${total}`
        : '✨ 질문 전송됨 · 답변 기다리는 중';
  }
  const fill = $('#sendStatusFill');
  if (fill) fill.style.width = `${total ? Math.max(6, Math.round((done / total) * 100)) : 6}%`;

  const jump = $('#sendStatusJumpBtn');
  const latest = latestAnsweredMemberId(instruction);
  if (jump) {
    jump.hidden = !latest;
    if (latest) jump.dataset.memberId = latest;
  }

  if (finished && info && !info.completedAt) {
    info.completedAt = Date.now();
    scheduleSendStatusHide(20_000, instruction.id);
  }
}

function showSendStatus(instructionId) {
  state.sendStatus = { instructionId, completedAt: null };
  state.answerWatch.add(instructionId);
  renderSendStatus();
}

/* 답변이 도착했을 때 그 카드로 정확히 이동한다 */
function goToAnswer(instructionId, memberId) {
  if (!instructionId) return;
  state.selectedInstructionId = instructionId;
  state.compareFilter = 'all';
  state.compareHighlightId = memberId || null;
  if (memberId) expandCardIfCollapsed(instructionId, memberId);
  renderCompare();
  renderHistory();
  renderMembers();
  if (memberId) scrollToCompareSlot(memberId);
  else {
    const board = $('#compareCard');
    if (board && typeof board.scrollIntoView === 'function') board.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

/* 전송 직후 비교 보드로 부드럽게 이동하며 새 지시를 강조한다 */
function jumpToCompareAfterSend(instructionId) {
  const board = $('#compareCard');
  if (!board) return;
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      try {
        board.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch (error) {
        board.scrollIntoView();
      }
      const bubble = $('#compareInstruction .instruction-bubble');
      if (bubble) {
        bubble.classList.remove('is-fresh');
        void bubble.offsetWidth;
        bubble.classList.add('is-fresh');
        window.setTimeout(() => bubble.classList.remove('is-fresh'), 2600);
      }
    });
  });
}

async function handleBroadcastSubmit(event) {
  event.preventDefault();
  if (!state.backend) {
    showToast('아직 연결 준비 중이에요. 잠시 후 다시 시도해 주세요.', 'error');
    return;
  }
  if (!state.profile) {
    showToast('먼저 내 피클 프로필을 설정해 주세요.', 'error');
    openProfileDialog();
    return;
  }

  const textarea = $('#instructionText');
  const text = textarea.value.trim();
  if (!text) {
    markInvalid(textarea);
    showToast('지시 내용을 입력해 주세요.', 'error');
    textarea.focus();
    return;
  }

  const active = getActiveRoster();
  const selected = active.filter((member) => isTargetChecked(member.id));
  if (selected.length === 0) {
    showToast('지시할 AI를 하나 이상 선택해 주세요.', 'error');
    return;
  }

  const targets = {};
  for (const member of selected) targets[member.id] = true;

  try {
    const now = state.backend.now();
    const id = await state.backend.addInstruction({
      text: text.slice(0, MAX_INSTRUCTION_LENGTH),
      targets,
      createdBy: state.profile.name,
      createdById: state.clientId,
      createdAt: now,
    });
    for (const member of selected) {
      await state.backend.setResponse(id, member.id, {
        status: 'idle',
        answer: '',
        updatedAt: now,
        updatedBy: '',
      });
    }
    state.selectedInstructionId = id;
    clearBackendFailure();
    await recordActivity();
    textarea.value = '';
    updateInstructionCharCount();
    showToast(`${selected.map((member) => member.name).join(', ')}에게 지시를 보냈어요.`);
    showSendStatus(id);
    renderAll();
    jumpToCompareAfterSend(id);

    // 제미나이·그록·오픈라우터를 대상으로 보냈다면 중계 서버에서 각각 답변을 받아 칸을 채운다.
    // (지시 전송을 막지 않도록 기다리지 않고 백그라운드로 나란히 진행한다)
    for (const relayMemberId of AI_RELAY_MEMBER_IDS) {
      if (targets[relayMemberId]) {
        requestRelayAnswer(relayMemberId, id, text.slice(0, MAX_INSTRUCTION_LENGTH));
      }
    }
  } catch (error) {
    handleBackendError(error);
  }
}

/* --------------------------------------------------------------------------
   AI 멤버 보드 (8개 + 커스텀)
   -------------------------------------------------------------------------- */
function memberStatusIcon(status) {
  if (status === 'done') return '✅';
  if (status === 'working') return '⚡';
  return '⏳';
}

function renderMembers() {
  const grid = $('#memberGrid');
  if (!grid) return;
  // 꺼 둔 멤버는 AI 상태 바에서도 완전히 빠진다 (멤버 관리 안에서만 보이고 거기서 다시 켤 수 있다)
  const roster = getActiveRoster();

  if (roster.length === 0) {
    grid.replaceChildren(
      h(
        'div',
        { class: 'empty member-strip-empty' },
        h('div', { class: 'empty-icon', 'aria-hidden': 'true' }, '🤖'),
        h('strong', {}, '켜진 AI 멤버가 없어요'),
        h('p', {}, '‘멤버 관리’에서 AI를 켜면 여기에 상태 카드가 나타나요.'),
        h(
          'div',
          { class: 'empty-actions' },
          h(
            'button',
            { type: 'button', class: 'btn btn-ghost btn-sm', on: { click: () => openManageDialog() } },
            '⚙️ 멤버 관리 열기',
          ),
        ),
      ),
    );
    syncQuickJumps();
    syncSceneState();
    return;
  }

  const cards = roster.map((member) => {
    const { latest, response, status } = getMemberSummary(member.id);
    const statusMeta = MEMBER_STATUS[status];
    const answer = response && typeof response.answer === 'string' ? response.answer.trim() : '';
    const hasAnswer = Boolean(answer);
    const sceneSelected = state.sceneSelectedMemberId === member.id;
    const compareHighlighted = state.compareHighlightId === member.id;

    return h(
      'article',
      {
        class: `member-card compact-member mstatus-${status}${member.enabled ? '' : ' is-disabled'}${sceneSelected ? ' is-scene-selected' : ''}${compareHighlighted ? ' is-compare-highlighted' : ''}`,
        dataset: { memberId: member.id },
        'aria-current': compareHighlighted ? 'true' : undefined,
        style: memberStyle(member),
        tabindex: '0',
        role: 'button',
        title: `${member.name} — 3D에서 집중 보기 · 아래 답변 카드 강조`,
        on: {
          click: (event) => {
            if (event.target.closest('button')) return;
            selectMemberFromStrip(member.id);
          },
          keydown: (event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              selectMemberFromStrip(member.id);
            }
          },
        },
      },
      h(
        'div',
        { class: 'cm-top' },
        h('span', { class: 'member-avatar cm-avatar', 'aria-hidden': 'true' }, member.emoji),
        h(
          'div',
          { class: 'cm-title' },
          h(
            'div',
            { class: 'cm-name-row' },
            h('h3', {}, member.name),
            autoBadgeNode(member, 'cm-auto-badge'),
          ),
          h('p', { class: 'member-role' }, member.role),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'cm-3d-btn',
            title: `${member.name} 3D에서 집중 보기`,
            'aria-label': `${member.name} 3D에서 집중 보기`,
            on: {
              click: (event) => {
                event.stopPropagation();
                focusSceneMember(member.id);
                renderMembers();
              },
            },
          },
          '3D',
        ),
      ),
      h(
        'div',
        { class: 'cm-status-row' },
        member.enabled
          ? h(
              'span',
              { class: `badge member-status cm-status ${statusMeta.cls}` },
              h('span', { class: 'cm-status-icon', 'aria-hidden': 'true' }, memberStatusIcon(status)),
              statusMeta.label,
            )
          : h('span', { class: 'badge member-status cm-status mstatus-off' }, '꺼짐'),
        hasAnswer ? h('span', { class: 'cm-answer-flag' }, '답변 있음') : null,
      ),
      h(
        'div',
        { class: 'cm-actions' },
        h(
          'button',
          {
            type: 'button',
            class: `cm-action-btn${hasAnswer ? '' : ' is-primary'}`,
            title: hasAnswer ? `${member.name} 답변 수정` : `${member.name} 답변 직접 입력`,
            on: {
              click: (event) => {
                event.stopPropagation();
                openMemberDialog(member.id);
              },
            },
          },
          hasAnswer ? '✍️ 수정' : '✍️ 답변',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'cm-action-btn cm-copy-btn',
            disabled: !latest,
            title: latest ? `${member.name}용 지시문 복사` : '아직 복사할 지시가 없어요',
            'aria-label': `${member.name}용 지시문 복사`,
            on: {
              click: (event) => {
                event.stopPropagation();
                copyMemberPrompt(member.id);
              },
            },
          },
          '📋',
        ),
      ),
    );
  });

  grid.replaceChildren(...cards);
  syncQuickJumps();
  syncSceneState();
}

/* 상단 바 자동 AI 바로가기(🥒 ✨ ⚡ 🌐) — 꺼 둔 멤버는 버튼도 숨긴다 */
function syncQuickJumps() {
  const group = $('#aiQuickJumps');
  if (!group) return;
  const enabled = new Set(getActiveRoster().map((member) => member.id));
  let shown = 0;
  for (const btn of $$('[data-ai-jump]', group)) {
    const memberId = btn.dataset.aiJump;
    const member = getMemberById(memberId);
    const visible = Boolean(member) && enabled.has(memberId);
    btn.hidden = !visible;
    if (visible && member) {
      const label = `${member.name} 답변 카드로 바로 가기`;
      btn.title = label;
      btn.setAttribute('aria-label', label);
      const textNode = $('.ai-jump-label', btn);
      if (textNode) textNode.textContent = member.name;
      const iconNode = $('.ai-jump-icon', btn);
      if (iconNode) iconNode.textContent = member.emoji;
    }
    if (visible) shown += 1;
  }
  group.hidden = shown === 0;
}

/* 화면에서 사라진 멤버를 가리키던 선택·강조를 정리한다 */
function pruneHiddenSelection() {
  const enabled = new Set(getActiveRoster().map((member) => member.id));
  if (state.sceneSelectedMemberId && !enabled.has(state.sceneSelectedMemberId)) state.sceneSelectedMemberId = null;
  if (state.compareHighlightId && !enabled.has(state.compareHighlightId)) state.compareHighlightId = null;
}

/* --------------------------------------------------------------------------
   3D 씬 연동 — scene.js 와는 CustomEvent 로만 연결
   -------------------------------------------------------------------------- */
function sceneMembersPayload() {
  return getRoster().map((member) => {
    const { status } = getMemberSummary(member.id);
    return {
      id: member.id,
      name: member.name,
      emoji: member.emoji,
      role: member.role,
      color: member.color,
      enabled: member.enabled,
      custom: member.custom,
      status,
    };
  });
}

function syncSceneState() {
  const payload = { room: state.room, members: sceneMembersPayload() };
  window.__pickleOfficeSceneState = payload;
  try {
    window.dispatchEvent(new CustomEvent('pickle-office:scene-state', { detail: payload }));
  } catch (error) {
    /* 3D 씬 연동은 선택 사항이라 실패해도 본문 기능에는 영향이 없다 */
  }
}

function applySceneSelectionHighlight(id) {
  const grid = $('#memberGrid');
  if (!grid) return;
  for (const card of $$('.member-card', grid)) {
    const selected = Boolean(id) && card.dataset.memberId === id;
    card.classList.toggle('is-scene-selected', selected);
    if (selected) card.setAttribute('aria-current', 'true');
    else card.removeAttribute('aria-current');
  }
}

function focusSceneMember(memberId, options) {
  const opts = options || {};
  const member = getMemberById(memberId);
  if (!member) return;
  state.sceneSelectedMemberId = memberId;
  applySceneSelectionHighlight(memberId);
  if (window.PickleOfficeScene && typeof window.PickleOfficeScene.setView === 'function') {
    // 앱이 직접 카메라를 옮길 때는 씬이 다시 이벤트를 쏘지 않게 조용히 보낸다
    window.PickleOfficeScene.setView(`member:${memberId}`, { silent: true });
  }
  if (opts.scrollToStage === false) return;
  const stage = $('#scene-stage');
  if (stage && typeof stage.scrollIntoView === 'function') {
    const rect = stage.getBoundingClientRect();
    if (rect.top < -20 || rect.bottom < window.innerHeight * 0.6) {
      stage.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
}

/* 답변 비교 보드에서 이 AI의 카드로 이동하며 강조 펄스를 준다 */
function compareSlotFor(memberId) {
  const grid = $('#compareGrid');
  if (!grid) return null;
  for (const slot of $$('.compare-slot', grid)) {
    if (slot.dataset.memberId === memberId) return slot;
  }
  return null;
}

function highlightCompareSlot(slot) {
  if (!slot) return;
  slot.classList.remove('is-jump-pulse');
  // 애니메이션을 다시 시작하려고 레이아웃을 한 번 강제로 계산한다
  void slot.offsetWidth;
  slot.classList.add('is-jump-pulse');
  window.setTimeout(() => slot.classList.remove('is-jump-pulse'), 2600);
}

function scrollToCompareSlot(memberId) {
  const run = () => {
    const board = $('#compareCard');
    if (!board) return;
    const slot = compareSlotFor(memberId);
    const target = slot || board;
    // 답변 카드가 화면보다 크면 제목이 맨 위에 오도록, 짧으면 가운데에 맞춘다
    let block = 'start';
    if (slot) {
      const rect = slot.getBoundingClientRect();
      block = rect.height > window.innerHeight * 0.82 ? 'start' : 'center';
    }
    try {
      target.scrollIntoView({ behavior: 'smooth', block });
    } catch (error) {
      target.scrollIntoView();
    }
    if (slot) highlightCompareSlot(slot);
  };
  // renderCompare()가 그리드를 다시 만든 다음 프레임에 이동한다
  window.requestAnimationFrame(() => window.requestAnimationFrame(run));
}

function focusCompareOnMember(memberId) {
  const member = getMemberById(memberId);
  if (!member) return;
  state.compareHighlightId = memberId;

  const all = sortInstructionsDesc(instructionList());
  const current = all.find((ins) => ins.id === state.selectedInstructionId) || all[0] || null;
  let selected = current;
  if (!selected || !(selected.targets && selected.targets[memberId])) {
    const latestForMember = all.find((ins) => ins.targets && ins.targets[memberId]);
    if (latestForMember) {
      state.selectedInstructionId = latestForMember.id;
      selected = latestForMember;
    }
  }

  // ‘답변 있는 AI만’ 필터 때문에 강조할 카드가 숨겨지지 않게 한다
  if (state.compareFilter === 'answered') {
    const response = selected ? getResponse(selected.id, memberId) : null;
    const hasAnswer = Boolean(response && typeof response.answer === 'string' && response.answer.trim());
    if (!hasAnswer) state.compareFilter = 'all';
  }
}

function selectMemberFromStrip(memberId) {
  const member = getMemberById(memberId);
  if (!member) return;
  focusCompareOnMember(memberId);
  if (state.selectedInstructionId) expandCardIfCollapsed(state.selectedInstructionId, memberId);
  focusSceneMember(memberId, { scrollToStage: false });
  renderMembers();
  renderCompare();
  renderHistory();
  scrollToCompareSlot(memberId);
}

window.addEventListener('pickle-office:scene-select', (event) => {
  const detail = event && event.detail ? event.detail : {};
  const id = detail.id ? String(detail.id) : null;
  state.sceneSelectedMemberId = id;
  applySceneSelectionHighlight(id);
  if (!id) return;
  focusCompareOnMember(id);
  if (detail.scroll === true && state.selectedInstructionId) {
    expandCardIfCollapsed(state.selectedInstructionId, id);
  }
  renderMembers();
  renderCompare();
  // 3D 명판을 직접 누른 경우에만 답변 카드로 내려간다 (하단 카메라 필은 3D에 머문다)
  if (detail.scroll === true) scrollToCompareSlot(id);
});

/* 상단(전체 뷰 옆) AI 이름 pill — 시계 확대 대신 그 AI의 답변 카드로 이동 */
window.addEventListener('pickle-office:member-pill', (event) => {
  const detail = event && event.detail ? event.detail : {};
  const id = detail.id ? String(detail.id) : '';
  if (!id || !getMemberById(id)) return;
  state.sceneSelectedMemberId = id;
  applySceneSelectionHighlight(id);
  focusCompareOnMember(id);
  if (state.selectedInstructionId) expandCardIfCollapsed(state.selectedInstructionId, id);
  renderMembers();
  renderCompare();
  renderHistory();
  scrollToCompareSlot(id);
});

window.addEventListener('pickle-office:scene-ready', () => {
  syncSceneState();
  if (window.PickleOfficeScene && state.sceneSelectedMemberId) {
    window.PickleOfficeScene.setView(`member:${state.sceneSelectedMemberId}`);
  }
});

/* --------------------------------------------------------------------------
   실시간 비교 · 지시 기록
   -------------------------------------------------------------------------- */
function selectInstruction(id) {
  state.selectedInstructionId = id;
  renderCompare();
  renderHistory();
  const card = $('#compareCard');
  if (card && typeof card.scrollIntoView === 'function') {
    const rect = card.getBoundingClientRect();
    if (rect.top < 0 || rect.top > window.innerHeight * 0.6) {
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }
}

/* --------------------------------------------------------------------------
   📜 지시 기록 바로가기 + 답변 카드 좌우 스와이프/이전·다음
   -------------------------------------------------------------------------- */
/* 상단 바 ‘📜 기록’ — 지시 기록 카드로 부드럽게 이동하고 잠깐 강조한다 */
let historyFlashTimer = null;
function jumpToHistorySection() {
  const section = $('#historySection');
  if (!section) return;

  // 접힌 패널/숨김 상태여도 먼저 펼쳐서 보이게 한다
  let node = section;
  while (node && node.nodeType === 1) {
    if (node.hidden) node.hidden = false;
    const style = window.getComputedStyle(node);
    if (style.display === 'none' && node !== section) node.style.display = '';
    node = node.parentElement;
  }

  const scroll = () => {
    try {
      section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } catch (error) {
      section.scrollIntoView();
    }
  };
  scroll();
  // 3D 캔버스·폰트 로딩으로 위치가 밀릴 때를 대비해 한 번 더 맞춘다
  window.setTimeout(scroll, 420);

  section.classList.remove('is-jump-flash');
  void section.offsetWidth;
  section.classList.add('is-jump-flash');
  if (historyFlashTimer) window.clearTimeout(historyFlashTimer);
  historyFlashTimer = window.setTimeout(() => section.classList.remove('is-jump-flash'), 2000);
}

/* 비교 보드에서 지금 화면에 보고 있는 AI — 강조 카드가 보이면 그 카드,
   아니면 뷰포트(상단 바 아래)에 가장 많이 드러난 카드를 고른다. 피클을 기본값으로 고정하지 않는다. */
function visibleCompareMemberId() {
  const grid = $('#compareGrid');
  if (!grid) return null;
  const slots = $$('.compare-slot[data-member-id]', grid);
  if (!slots.length) return null;

  const topbar = $('#topbar');
  const viewTop = topbar ? topbar.getBoundingClientRect().bottom : 0;
  const viewBottom = window.innerHeight || document.documentElement.clientHeight || 0;

  const visibleHeight = (slot) => {
    const rect = slot.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return 0;
    return Math.min(rect.bottom, viewBottom) - Math.max(rect.top, viewTop);
  };

  // 명시적으로 고른 AI(강조 카드)가 화면에 남아 있으면 그 카드를 유지한다
  if (state.compareHighlightId) {
    const chosen = compareSlotFor(state.compareHighlightId);
    if (chosen && visibleHeight(chosen) > 24) return state.compareHighlightId;
  }

  let bestId = null;
  let bestScore = 0;
  const mid = (viewTop + viewBottom) / 2;
  for (const slot of slots) {
    const rect = slot.getBoundingClientRect();
    const visible = visibleHeight(slot);
    if (visible <= 0) continue;
    const shownCenter = (Math.max(rect.top, viewTop) + Math.min(rect.bottom, viewBottom)) / 2;
    // 많이 보이는 카드 우선, 비슷하면 화면 가운데에 가까운 카드
    const score = visible * 1000 - Math.abs(shownCenter - mid);
    if (score > bestScore) {
      bestScore = score;
      bestId = slot.dataset.memberId || null;
    }
  }
  if (bestId) return bestId;
  // 화면에 카드가 전혀 없으면(지시 카드 위쪽 등) 특정 AI를 강제로 고르지 않는다.
  // → 이전/다음 전환이 다른 AI(예: 피클)로 스크롤되지 않고 제자리에서 바뀐다.
  return null;
}

function currentCompareMemberId() {
  return visibleCompareMemberId();
}

/* 지금 선택한 지시가 최근 지시 목록에서 몇 번째인지 (0 = 가장 최근) */
function instructionPosition() {
  const all = sortInstructionsDesc(instructionList());
  const index = all.findIndex((ins) => ins.id === state.selectedInstructionId);
  return { all, index: index < 0 ? 0 : index, total: all.length };
}

/* html { scroll-behavior: smooth } 때문에 일반 scrollBy도 부드럽게 움직인다.
   전환 순간 카드 위치를 그대로 지키려면 애니메이션 없는 즉시 스크롤이 필요하다. */
function scrollWindowByInstant(deltaY) {
  if (!deltaY || Math.abs(deltaY) < 0.5) return;
  const root = document.documentElement;
  const previous = root.style.scrollBehavior;
  root.style.scrollBehavior = 'auto';
  try {
    window.scrollBy(0, deltaY);
  } catch (error) {
    window.scrollBy(0, deltaY);
  } finally {
    root.style.scrollBehavior = previous;
  }
}

/* direction: +1 = 이전(더 오래된) 지시, -1 = 다음(더 최신) 지시 */
function stepInstruction(direction, memberId) {
  const { all, index, total } = instructionPosition();
  if (total < 2) {
    showToast('아직 넘겨 볼 지시가 하나뿐이에요.', 'info', { duration: 1400 });
    return false;
  }
  const nextIndex = index + direction;
  if (nextIndex < 0 || nextIndex >= total) {
    showToast(direction > 0 ? '가장 오래된 지시예요.' : '가장 최근 지시예요.', 'info', { duration: 1400 });
    return false;
  }

  const target = all[nextIndex];
  const focusMemberId = memberId || currentCompareMemberId();

  // 전환 전에 보고 있던 같은 AI 카드의 화면 위치를 기억한다
  const anchorBefore = focusMemberId ? compareSlotFor(focusMemberId) : null;
  let anchorTopBefore = null;
  let anchorWasVisible = false;
  if (anchorBefore) {
    const rect = anchorBefore.getBoundingClientRect();
    const topbar = $('#topbar');
    const viewTop = topbar ? topbar.getBoundingClientRect().bottom : 0;
    const viewBottom = window.innerHeight || document.documentElement.clientHeight || 0;
    anchorTopBefore = rect.top;
    anchorWasVisible = rect.bottom > viewTop && rect.top < viewBottom;
  }

  state.selectedInstructionId = target.id;
  if (focusMemberId) {
    state.compareHighlightId = focusMemberId;
    expandCardIfCollapsed(target.id, focusMemberId);
  }

  renderCompare();
  renderHistory();
  renderMembers();

  if (focusMemberId) {
    // 같은 AI 카드를 화면의 같은 자리에 둔 채 내용만 바꾼다.
    // (피클 등 다른 카드로 강제 스크롤하지 않는다)
    window.requestAnimationFrame(() =>
      window.requestAnimationFrame(() => {
        const slot = compareSlotFor(focusMemberId);
        if (!slot) return;
        if (anchorWasVisible && anchorTopBefore !== null) {
          // 같은 AI 카드를 화면의 같은 자리에 둔다
          const afterTop = slot.getBoundingClientRect().top;
          scrollWindowByInstant(afterTop - anchorTopBefore);
        }
        // 보고 있던 카드가 없었다면 아무 곳으로도 스크롤하지 않는다(제자리 전환).
        slot.classList.remove('is-nav-swap');
        slot.style.setProperty('--nav-from', direction > 0 ? '26px' : '-26px');
        void slot.offsetWidth;
        slot.classList.add('is-nav-swap');
        window.setTimeout(() => slot.classList.remove('is-nav-swap'), 620);
      }),
    );
  }

  const member = focusMemberId ? getMemberById(focusMemberId) : null;
  showToast(
    `📜 ${nextIndex + 1}/${total} · ${member ? member.name + ' · ' : ''}${direction > 0 ? '이전' : '다음'} 지시 답변`,
    'info',
    { duration: 1600 },
  );
  return true;
}

/* 상단 바 4개 자동 AI 바로가기 — 그 AI의 답변 카드로 부드럽게 이동하고 잠깐 강조한다 */
function jumpToAutoAiCard(memberId) {
  const member = getMemberById(memberId);
  if (!member || !member.enabled) return;
  focusCompareOnMember(memberId);
  if (state.selectedInstructionId) expandCardIfCollapsed(state.selectedInstructionId, memberId);
  renderMembers();
  renderCompare();
  renderHistory();
  scrollToCompareSlot(memberId);
}

/* 좌우 스와이프 — 카드 위에서 가로로 밀면 이전/다음 지시 답변 */
const SWIPE_MIN_DX = 56;
const SWIPE_RATIO = 1.4;
let compareSwipe = null;

function swipeBlockedTarget(target) {
  if (!target || typeof target.closest !== 'function') return true;
  // 버튼·링크·입력·textarea 위에서는 스와이프하지 않는다 (누르거나 글자 선택)
  if (target.closest('button, a, input, textarea, select, label, [contenteditable="true"]')) return true;
  const selection = window.getSelection ? window.getSelection() : null;
  if (selection && selection.type === 'Range' && String(selection).length > 0) return true;
  return false;
}

function bindCompareSwipe() {
  const grid = $('#compareGrid');
  if (!grid || grid.dataset.swipeBound === '1') return;
  grid.dataset.swipeBound = '1';

  grid.addEventListener(
    'touchstart',
    (event) => {
      compareSwipe = null;
      if (event.touches.length !== 1) return;
      if (swipeBlockedTarget(event.target)) return;
      const slot = event.target.closest ? event.target.closest('.compare-slot') : null;
      if (!slot) return;
      const touch = event.touches[0];
      compareSwipe = { x: touch.clientX, y: touch.clientY, memberId: slot.dataset.memberId || null };
    },
    { passive: true },
  );

  grid.addEventListener(
    'touchend',
    (event) => {
      const start = compareSwipe;
      compareSwipe = null;
      if (!start) return;
      const touch = event.changedTouches && event.changedTouches[0];
      if (!touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.abs(dx) < SWIPE_MIN_DX) return;
      if (Math.abs(dx) <= Math.abs(dy) * SWIPE_RATIO) return; // 세로 스크롤이면 무시
      // 왼쪽으로 밀면 목록의 다음(= 더 오래된), 오른쪽으로 밀면 이전(= 더 최신) 지시
      stepInstruction(dx < 0 ? 1 : -1, start.memberId);
    },
    { passive: true },
  );

  grid.addEventListener('touchcancel', () => { compareSwipe = null; }, { passive: true });
}

/* --------------------------------------------------------------------------
   AI 자동 답변 (Cloudflare Worker 중계) — 제미나이 ✨ · 그록 ⚡ · 오픈라우터 🌐
   - AI_RELAY_URL 로 { prompt, provider } 를 보내 답변을 받아 responses/{instId}/{memberId} 에 기록
   - 실패해도 슬롯이 '작업중'에 갇히지 않도록 항상 '대기중'으로 되돌린다
   -------------------------------------------------------------------------- */
const relayPending = new Set(); // 같은 지시·같은 AI에 대한 중복 요청 방지 ('memberId|instructionId')

function relayPendingKey(memberId, instructionId) {
  return `${memberId}|${instructionId}`;
}

function relayIsPending(memberId, instructionId) {
  return relayPending.has(relayPendingKey(memberId, instructionId));
}

function relayNow() {
  if (state.backend && typeof state.backend.now === 'function') return state.backend.now();
  return Date.now();
}

function relayErrorMessage(status, rawMessage) {
  const detail = typeof rawMessage === 'string' ? rawMessage.trim() : '';
  if (status === 404) return '중계 서버(Worker)가 아직 켜지지 않았어요. Cloudflare에서 Production 스위치를 켜 주세요.';
  if (status === 429) return '무료 한도가 잠시 찼어요 — 1분쯤 뒤에 다시 눌러 주세요.';
  if (status === 504) return '무료 모델이 너무 늦게 답해 시간이 초과됐어요. 잠시 후 다시 눌러 주세요.';
  if (status === 502 || status === 503) return detail || '중계 서버가 잠시 응답하지 않아요. 잠시 후 다시 시도해 주세요.';
  if (/GEMINI_API_KEY/i.test(detail)) return '중계 서버에 GEMINI_API_KEY가 아직 없어요. Cloudflare → Settings → Variables and Secrets에 키를 넣어 주세요.';
  if (/GROQ_API_KEY/i.test(detail)) return '중계 서버에 GROQ_API_KEY가 아직 없어요. Cloudflare → Settings → Variables and Secrets에 키를 넣어 주세요.';
  if (/OPENROUTER_API_KEY/i.test(detail)) return '중계 서버에 OPENROUTER_API_KEY가 아직 없어요. Cloudflare → Settings → Variables and Secrets에 키를 넣어 주세요.';
  if (/rate limit|too many requests|한도/i.test(detail)) return '무료 사용량 한도에 잠시 닿았어요. 1분쯤 뒤에 다시 시도해 주세요.';
  if (detail) return detail;
  return status ? `중계 서버 오류 (HTTP ${status})` : '중계 서버 오류';
}

async function fetchRelayAnswer(provider, prompt) {
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? window.setTimeout(() => controller.abort(), AI_RELAY_TIMEOUT_MS) : null;
  try {
    const response = await fetch(AI_RELAY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, provider }),
      signal: controller ? controller.signal : undefined,
    });

    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }

    if (!response.ok) {
      const message = data && typeof data.error === 'string' ? data.error : '';
      throw new Error(relayErrorMessage(response.status, message));
    }
    if (!data || data.ok !== true || typeof data.answer !== 'string' || !data.answer.trim()) {
      const message = data && typeof data.error === 'string' ? data.error : '';
      throw new Error(relayErrorMessage(response.status, message) || '중계 서버가 빈 답변을 보냈어요.');
    }
    return data.answer.trim();
  } catch (error) {
    if (error && error.name === 'AbortError') {
      throw new Error('무료 모델이 오래 걸려 응답을 기다리지 못했어요(60초). 잠시 후 다시 눌러 주세요.');
    }
    if (error && error.name === 'TypeError') {
      throw new Error('중계 서버에 닿지 못했어요. 인터넷 연결과 Worker 상태를 확인해 주세요.');
    }
    throw error instanceof Error ? error : new Error(String(error));
  } finally {
    if (timer) window.clearTimeout(timer);
  }
}

async function runRelayAnswer(memberId, instructionId, prompt) {
  const relay = AI_RELAY_PROVIDERS[memberId];
  if (!relay || !state.backend || !instructionId) return;
  const key = relayPendingKey(memberId, instructionId);
  if (relayPending.has(key)) return;
  relayPending.add(key);
  renderCompare();

  try {
    await state.backend.setResponse(instructionId, memberId, {
      status: 'working',
      answer: '',
      updatedAt: relayNow(),
      updatedBy: relay.name,
    });
    clearBackendFailure();

    const answer = await fetchRelayAnswer(relay.provider, prompt);

    await state.backend.setResponse(instructionId, memberId, {
      status: 'done',
      answer: answer.slice(0, MAX_ANSWER_LENGTH),
      updatedAt: relayNow(),
      updatedBy: relay.name,
    });
    clearBackendFailure();
    renderCompare();
    renderMembers();
    renderHistory();
    showToast(`${relay.emoji} ${relay.name} 답변이 도착했어요!`, 'info', {
      duration: 12_000,
      action: {
        label: '새 답변 바로 보기',
        onClick: () => goToAnswer(instructionId, memberId),
      },
    });
    recordActivity();
  } catch (error) {
    // 중계 실패 · 기록 실패 어느 쪽이든 '작업중'에 남지 않게 되돌린다
    const message = error && error.message ? String(error.message) : '알 수 없는 오류';
    try {
      await state.backend.setResponse(instructionId, memberId, {
        status: 'idle',
        answer: '',
        updatedAt: relayNow(),
        updatedBy: relay.name,
      });
      renderCompare();
      renderMembers();
    } catch (innerError) {
      handleBackendError(innerError);
    }
    showToast(`${relay.name} 자동 답변 실패 · ${message}`, 'error');
  } finally {
    relayPending.delete(key);
    renderCompare();
  }
}

/* 자동 답변 버튼 · 이미 받은 답변은 건드리지 않는다 */
function requestRelayAnswer(memberId, instructionId, prompt) {
  const relay = AI_RELAY_PROVIDERS[memberId];
  if (!relay) return;
  const instruction = instructionList().find((item) => item.id === instructionId);
  const text = typeof prompt === 'string' ? prompt : instruction && instruction.text ? instruction.text : '';
  if (!text.trim()) {
    showToast('지시 내용이 비어 있어 자동 답변을 받을 수 없어요.', 'error');
    return;
  }
  if (relayIsPending(memberId, instructionId)) return;
  runRelayAnswer(memberId, instructionId, text).catch((error) => {
    relayPending.delete(relayPendingKey(memberId, instructionId));
    showToast(`${relay.name} 자동 답변 실패 · ${error && error.message ? error.message : '알 수 없는 오류'}`, 'error');
  });
}

/* 빈 슬롯·대상 아님 슬롯에 붙는 '⚡ {AI} 자동 답변' 버튼 */
function relaySlotButton(member, instruction, statusKey) {
  const relay = AI_RELAY_PROVIDERS[member.id];
  if (!relay) return null;
  const pending = relayIsPending(member.id, instruction.id);
  const busy = pending || statusKey === 'working';
  return h(
    'button',
    {
      type: 'button',
      class: `btn btn-xs slot-relay-btn slot-relay-${member.id}`,
      title: `${relay.name}가 이 지시를 바로 읽고 답변을 채워요 (무료)`,
      'aria-label': `${member.name} 자동 답변 받기`,
      disabled: busy,
      on: { click: () => requestRelayAnswer(member.id, instruction.id) },
    },
    busy ? '⚡ 답변 생성 중…' : `⚡ ${member.name} 자동 답변`,
  );
}

/* --------------------------------------------------------------------------
   🤝 AI 상호검증 — 서로 검증 → 피클 최종 결론
   - 이미 답한 자동 중계 AI(제미나이·그록·오픈라우터)에게 다른 AI들의 답변을 보여 주고
     "틀린 사실 · 빠진 핵심 · 동의하는 점" 검증을 받아 각 AI 답변 끝에 붙인다.
   - 그다음 피클 앞으로 최종 결론 지시를 새로 보내, 1분 워처가 모든 답변 + 검증을
     읽고 [피클 최종 결론]을 쓰게 한다. (기존 답변은 지우지 않는다)
   -------------------------------------------------------------------------- */
const CROSS_REVIEW_MARK = '[🔍 상호검증 결과]';
const CROSS_REVIEW_PER_ANSWER = 1400; // 다른 AI 한 명당 검증 프롬프트에 넣는 답변 길이
const CROSS_REVIEW_MIN_ANSWERS = 2;

/* 상호검증 결과가 붙기 전의 순수 답변 */
function baseAnswerOf(instruction, memberId) {
  if (!instruction) return '';
  const response = getResponse(instruction.id, memberId);
  const answer = response && typeof response.answer === 'string' ? response.answer : '';
  const cut = answer.indexOf(CROSS_REVIEW_MARK);
  return (cut >= 0 ? answer.slice(0, cut) : answer).trim();
}

function crossReviewPlan(instruction) {
  const answers = instruction ? answersOf(instruction).map(({ member }) => ({ member, answer: baseAnswerOf(instruction, member.id) })).filter((item) => item.answer) : [];
  const reviewers = answers.filter(({ member }) => Boolean(AI_RELAY_PROVIDERS[member.id]));
  return {
    answers,
    reviewers,
    answered: answers.length,
    ready: answers.length >= CROSS_REVIEW_MIN_ANSWERS && reviewers.length > 0,
  };
}

function isCrossReviewRunning(instructionId) {
  return Boolean(instructionId) && state.crossReview === instructionId;
}

function buildCrossReviewPrompt(instruction, reviewer, others) {
  const lines = [
    '🤝 AI 상호검증 요청',
    `원래 질문: ${instruction.text}`,
    '',
    '함께 답한 다른 AI들의 답변:',
  ];
  others.forEach(({ member, answer }) => {
    lines.push(`— ${member.emoji} ${member.name}: ${excerpt(answer, CROSS_REVIEW_PER_ANSWER)}`);
  });
  lines.push('');
  lines.push(`${reviewer.name} 본인의 답변은 검증 대상에서 뺐습니다.`);
  lines.push('위 다른 AI들의 답변에서 1) 틀린 사실 2) 빠진 핵심 3) 동의하는 점을 3줄로 날카롭게 검증해 주세요.');
  lines.push('짧은 한국어 문장으로 쓰고, 마지막 줄은 "한 줄 총평: ..."으로 마무리하세요. ###, ** 같은 기호는 쓰지 마세요.');
  return lines.join('\n');
}

async function runCrossVerification(instructionId) {
  if (!state.backend) {
    showToast('아직 연결 준비 중이에요. 잠시 후 다시 시도해 주세요.', 'error');
    return;
  }
  const instruction = instructionId ? getInstructionById(instructionId) : null;
  if (!instruction) {
    showToast('먼저 비교할 지시를 하나 골라 주세요.', 'error');
    return;
  }
  if (isCrossReviewRunning(instruction.id)) return;

  const plan = crossReviewPlan(instruction);
  if (plan.answered < CROSS_REVIEW_MIN_ANSWERS) {
    showToast(`AI 답변이 ${CROSS_REVIEW_MIN_ANSWERS}개 이상 모여야 상호검증을 할 수 있어요.`);
    return;
  }
  if (plan.reviewers.length === 0) {
    showToast('자동 답변 AI(제미나이·그록·오픈라우터) 중 답한 AI가 있어야 상호검증을 할 수 있어요. 그 AI들도 대상으로 보내 주세요.', 'error');
    return;
  }

  state.crossReview = instruction.id;
  renderCompareCounts(instruction);
  renderCompare();
  showToast(
    `🤝 상호검증 시작 · ${plan.reviewers.map(({ member }) => member.name).join('·')}가 서로의 답변을 검증해요.`,
    'info',
    { duration: 9000 },
  );

  const failures = [];
  let done = 0;

  try {
    await Promise.all(
      plan.reviewers.map(async ({ member }) => {
        const relay = AI_RELAY_PROVIDERS[member.id];
        const others = plan.answers.filter((item) => item.member.id !== member.id);
        if (!others.length) return;
        try {
          const review = (await fetchRelayAnswer(relay.provider, buildCrossReviewPrompt(instruction, member, others))).trim();
          const baseAnswer = baseAnswerOf(instruction, member.id);
          const header = `\n\n${CROSS_REVIEW_MARK}\n`;
          const keep = Math.max(800, MAX_ANSWER_LENGTH - review.length - header.length - 8);
          const kept = baseAnswer.length > keep ? `${baseAnswer.slice(0, keep)}…` : baseAnswer;
          const answer = `${kept}${header}${review}`.slice(0, MAX_ANSWER_LENGTH);
          await state.backend.setResponse(instruction.id, member.id, {
            status: 'done',
            answer,
            updatedAt: relayNow(),
            updatedBy: `${relay.name} · 상호검증`,
          });
          done += 1;
          clearBackendFailure();
          renderCompare();
          renderMembers();
        } catch (error) {
          failures.push(`${relay.name}: ${error && error.message ? error.message : '알 수 없는 오류'}`);
        }
      }),
    );

    if (done === 0) {
      showToast(`상호검증 실패 · ${failures[0] || '중계 서버 응답이 없어요.'}`, 'error');
      return;
    }

    // 피클에게 최종 결론 지시를 새로 보낸다 (기존 답변·검증 결과는 그대로 둔다)
    const now = state.backend.now();
    const question = excerpt(instruction.text, 700);
    const text = [
      '[🤝 AI 상호검증 → 피클 최종 결론]',
      `원 지시 ID: ${instruction.id}`,
      `원 질문: ${question}`,
      '',
      `원 지시에 대한 모든 AI의 답변과 각 답변 끝의 ${CROSS_REVIEW_MARK} 블록을 읽고, 서로 틀린 사실은 바로잡아 [피클 최종 결론] 하나로 정리해 주세요.`,
    ]
      .join('\n')
      .slice(0, MAX_INSTRUCTION_LENGTH);
    const id = await state.backend.addInstruction({
      text,
      targets: { pickle: true },
      createdBy: '🤝 AI 상호검증',
      createdById: state.clientId,
      createdAt: now,
    });
    await state.backend.setResponse(id, 'pickle', {
      status: 'idle',
      answer: '',
      updatedAt: now,
      updatedBy: '상호검증 요청',
    });
    clearBackendFailure();
    await recordActivity();
    state.selectedInstructionId = id;
    renderAll();
    showToast(
      `🤝 상호검증 완료 · ${done}개 AI가 검증했어요. 1분 안에 피클이 최종 결론을 올려요.`,
      'info',
      {
        duration: 14_000,
        action: {
          label: '피클 최종 결론 보기',
          onClick: () => goToAnswer(id, 'pickle'),
        },
      },
    );
    if (failures.length) {
      window.setTimeout(() => showToast(`일부 검증 실패 · ${failures[0]}`, 'error'), 1200);
    }
  } finally {
    state.crossReview = null;
    renderCompareCounts(getInstructionById(instruction.id));
    renderCompare();
  }
}

/* --------------------------------------------------------------------------
   답변 마크다운 정리 — ### 제목, **굵게**, > 인용, *·- 목록, 표를 DOM 노드로 안전하게 그린다
   - innerHTML 을 쓰지 않고 textContent / createElement 만 사용한다
   -------------------------------------------------------------------------- */
function appendInlineMarkdown(parent, text) {
  const source = String(text === null || text === undefined ? '' : text);
  const pattern = /(\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|`[^`\n]+`|<br\s*\/?>)/gi;
  let lastIndex = 0;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    if (match.index > lastIndex) {
      parent.append(document.createTextNode(source.slice(lastIndex, match.index)));
    }
    const token = match[0];
    if (token.startsWith('**') || token.startsWith('__')) {
      const strong = document.createElement('strong');
      appendInlineMarkdown(strong, token.slice(2, -2));
      parent.append(strong);
    } else if (token.startsWith('~~')) {
      const del = document.createElement('del');
      appendInlineMarkdown(del, token.slice(2, -2));
      parent.append(del);
    } else if (token.startsWith('`')) {
      const code = document.createElement('code');
      code.className = 'md-code';
      code.textContent = token.slice(1, -1);
      parent.append(code);
    } else {
      parent.append(document.createElement('br'));
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < source.length) {
    parent.append(document.createTextNode(source.slice(lastIndex)));
  }
  return parent;
}

/* 한 줄 전체가 *기울임* 으로 감싸진 소제목이면 이탤릭으로 정리한다 */
function appendLineMarkdown(parent, text) {
  const source = String(text === null || text === undefined ? '' : text).trim();
  const wrapped = source.match(/^\*(?!\*)([^*\n]+?)\*$/);
  if (wrapped) {
    const em = document.createElement('em');
    em.className = 'md-em';
    appendInlineMarkdown(em, wrapped[1]);
    parent.append(em);
    return parent;
  }
  return appendInlineMarkdown(parent, source);
}

function splitMarkdownTableRow(line) {
  let s = String(line || '').trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map((cell) => cell.trim());
}

function isMarkdownTableDivider(cells) {
  return (
    Array.isArray(cells) &&
    cells.length > 0 &&
    cells.every((cell) => /^:?-{2,}:?$/.test(cell.replace(/\s+/g, '')))
  );
}

function buildMarkdownTable(lines) {
  const rows = lines.map(splitMarkdownTableRow);
  const hasHeader = rows.length >= 2 && isMarkdownTableDivider(rows[1]);
  const header = hasHeader ? rows[0] : null;
  const body = hasHeader ? rows.slice(2) : rows;
  const columns = rows.reduce((max, row) => Math.max(max, row.length), 0) || 1;

  const wrap = document.createElement('div');
  wrap.className = 'md-table-wrap';
  const table = document.createElement('table');
  table.className = 'md-table';

  if (header) {
    const thead = document.createElement('thead');
    const tr = document.createElement('tr');
    for (let c = 0; c < columns; c += 1) {
      const th = document.createElement('th');
      th.scope = 'col';
      appendInlineMarkdown(th, header[c] || '');
      tr.append(th);
    }
    thead.append(tr);
    table.append(thead);
  }

  const tbody = document.createElement('tbody');
  for (const row of body) {
    if (isMarkdownTableDivider(row)) continue;
    const tr = document.createElement('tr');
    for (let c = 0; c < columns; c += 1) {
      const td = document.createElement('td');
      appendInlineMarkdown(td, row[c] || '');
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(tbody);
  wrap.append(table);
  return wrap;
}

function buildAnswerContent(text) {
  const fragment = document.createDocumentFragment();
  const lines = String(text === null || text === undefined ? '' : text)
    .replace(/\r\n?/g, '\n')
    .split('\n');
  let i = 0;

  const startsBlock = (rawLine) => {
    const t = rawLine.trim();
    if (!t) return true;
    if (/^(```|~~~)/.test(t)) return true;
    if (/^([-*_])(\s*\1){2,}$/.test(t)) return true;
    if (t.startsWith('|') && t.indexOf('|', 1) > 0) return true;
    if (/^#{1,6}\s+/.test(t)) return true;
    if (/^>/.test(t)) return true;
    if (/^\s*[-*+•]\s+/.test(rawLine)) return true;
    if (/^\s*\d+[.)]\s+/.test(rawLine)) return true;
    return false;
  };

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // ``` 코드 블록
    if (/^(```|~~~)/.test(trimmed)) {
      const fence = trimmed.slice(0, 3);
      const codeLines = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith(fence)) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const pre = document.createElement('pre');
      pre.className = 'md-codeblock';
      const code = document.createElement('code');
      code.textContent = codeLines.join('\n');
      pre.append(code);
      fragment.append(pre);
      continue;
    }

    // [🔍 상호검증 결과] — 검증 섹션 구분 헤더
    if (trimmed.startsWith(CROSS_REVIEW_MARK)) {
      const head = document.createElement('div');
      head.className = 'md-crossreview-head';
      const icon = document.createElement('span');
      icon.className = 'md-crossreview-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.textContent = '🔍';
      const label = document.createElement('span');
      label.textContent = '상호검증 결과 · 다른 AI들이 이 답변을 검증했어요';
      head.append(icon, label);
      fragment.append(head);
      i += 1;
      continue;
    }

    // --- 구분선
    if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) {
      const hr = document.createElement('div');
      hr.className = 'md-hr';
      hr.setAttribute('role', 'separator');
      fragment.append(hr);
      i += 1;
      continue;
    }

    // | 표 |
    if (trimmed.startsWith('|') && trimmed.indexOf('|', 1) > 0) {
      const tableLines = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i += 1;
      }
      fragment.append(buildMarkdownTable(tableLines));
      continue;
    }

    // # 제목
    const heading = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (heading) {
      const level = Math.min(4, Math.max(1, heading[1].length));
      const node = document.createElement('div');
      node.className = `md-heading md-heading-${level >= 3 ? 3 : level}`;
      appendInlineMarkdown(node, heading[2].replace(/\s+#+\s*$/, '').trim());
      fragment.append(node);
      i += 1;
      continue;
    }

    // > 인용 (연속된 > 줄을 한 블록으로)
    if (/^>/.test(trimmed)) {
      const quote = document.createElement('div');
      quote.className = 'md-quote';
      while (i < lines.length && /^\s*>/.test(lines[i])) {
        const content = lines[i].replace(/^\s*>\s?/, '');
        i += 1;
        if (!content.trim()) continue;
        const quotedBullet = content.match(/^\s*[-*+•]\s+(.*)$/);
        const row = document.createElement(quotedBullet ? 'div' : 'p');
        row.className = quotedBullet ? 'md-quote-line md-quote-bullet' : 'md-quote-line';
        if (quotedBullet) {
          const mark = document.createElement('span');
          mark.className = 'md-quote-mark';
          mark.setAttribute('aria-hidden', 'true');
          mark.textContent = '•';
          const body = document.createElement('span');
          body.className = 'md-quote-text';
          appendInlineMarkdown(body, quotedBullet[1]);
          row.append(mark, body);
        } else {
          appendLineMarkdown(row, content.trim());
        }
        quote.append(row);
      }
      if (quote.childNodes.length) fragment.append(quote);
      continue;
    }

    // - 목록
    const bullet = raw.match(/^(\s*)[-*+•]\s+(.*)$/);
    if (bullet) {
      const indent = bullet[1].replace(/\t/g, '  ').length;
      const level = indent >= 4 ? 2 : indent >= 2 ? 1 : 0;
      const row = document.createElement('div');
      row.className = `md-li md-li-${level}`;
      const mark = document.createElement('span');
      mark.className = 'md-li-mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = level === 0 ? '•' : '–';
      const body = document.createElement('span');
      body.className = 'md-li-text';
      appendInlineMarkdown(body, bullet[2]);
      row.append(mark, body);
      fragment.append(row);
      i += 1;
      continue;
    }

    // 1. 번호 목록
    const numbered = raw.match(/^(\s*)(\d+)[.)]\s+(.*)$/);
    if (numbered) {
      const indent = numbered[1].replace(/\t/g, '  ').length;
      const level = indent >= 2 ? 1 : 0;
      const row = document.createElement('div');
      row.className = `md-li md-num md-li-${level}`;
      const mark = document.createElement('span');
      mark.className = 'md-num-mark';
      mark.textContent = `${numbered[2]}.`;
      const body = document.createElement('span');
      body.className = 'md-li-text';
      appendInlineMarkdown(body, numbered[3]);
      row.append(mark, body);
      fragment.append(row);
      i += 1;
      continue;
    }

    // 일반 문단 (연속된 줄을 한 문단으로)
    const para = document.createElement('p');
    para.className = 'md-p';
    let first = true;
    while (i < lines.length && !startsBlock(lines[i])) {
      if (!first) para.append(document.createTextNode('\n'));
      appendLineMarkdown(para, lines[i].trim());
      first = false;
      i += 1;
    }
    if (!first) fragment.append(para);
  }

  return fragment;
}

/* --------------------------------------------------------------------------
   답변 카드 접기 / 펼치기
   - (방, 지시, AI) 단위로 기억해 두어 Firebase 갱신·새로고침에도 접은 상태를 유지한다
   - 접어도 카드 머리(이름·배지·상태·토글)는 항상 보인다
   -------------------------------------------------------------------------- */
const COLLAPSED_CARDS_KEY = 'pickle-office:collapsed-cards:v1';
const collapsedCards = loadCollapsedCards();

function loadCollapsedCards() {
  try {
    const raw = storage.get(COLLAPSED_CARDS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((key) => typeof key === 'string').slice(-500) : []);
  } catch (error) {
    return new Set();
  }
}

function saveCollapsedCards() {
  try {
    storage.set(COLLAPSED_CARDS_KEY, JSON.stringify(Array.from(collapsedCards).slice(-500)));
  } catch (error) {
    /* 저장 공간이 막혀 있으면 이번 화면에서만 접힘 상태를 유지한다 */
  }
}

function collapseCardKey(instructionId, memberId) {
  return `${state.room}|${instructionId}|${memberId}`;
}

function isCardCollapsed(instructionId, memberId) {
  if (!instructionId || !memberId) return false;
  return collapsedCards.has(collapseCardKey(instructionId, memberId));
}

function setCardCollapsed(instructionId, memberId, collapsed) {
  if (!instructionId || !memberId) return;
  const key = collapseCardKey(instructionId, memberId);
  if (collapsed) collapsedCards.add(key);
  else collapsedCards.delete(key);
  saveCollapsedCards();
}

function expandCardIfCollapsed(instructionId, memberId) {
  if (isCardCollapsed(instructionId, memberId)) setCardCollapsed(instructionId, memberId, false);
}

function collapseToggleLabel(collapsed) {
  return collapsed ? '펼치기 ▸' : '접기 ▾';
}

function collapseToggleButton(instruction, member, collapsed) {
  return h(
    'button',
    {
      type: 'button',
      class: 'slot-collapse-btn',
      'aria-expanded': String(!collapsed),
      'aria-label': `${member.name} 답변 ${collapsed ? '펼치기' : '접기'}`,
      title: `${member.name} 답변 ${collapsed ? '펼치기' : '접기'}`,
      dataset: { collapseToggle: member.id },
      on: {
        click: (event) => {
          event.preventDefault();
          event.stopPropagation();
          const btn = event.currentTarget;
          const card = btn.closest('.compare-slot');
          if (!card) return;
          const next = !card.classList.contains('is-collapsed');
          card.classList.toggle('is-collapsed', next);
          setCardCollapsed(instruction.id, member.id, next);
          btn.textContent = collapseToggleLabel(next);
          btn.setAttribute('aria-expanded', String(!next));
          btn.setAttribute('aria-label', `${member.name} 답변 ${next ? '펼치기' : '접기'}`);
          btn.title = `${member.name} 답변 ${next ? '펼치기' : '접기'}`;
        },
      },
    },
    collapseToggleLabel(collapsed),
  );
}

function renderCompareSlot(instruction, member) {
  const isTarget = Boolean(instruction.targets && instruction.targets[member.id]);
  const response = getResponse(instruction.id, member.id);
  const statusKey = response && MEMBER_STATUS[response.status] ? response.status : 'idle';
  const statusMeta = MEMBER_STATUS[statusKey];
  const answer = response && typeof response.answer === 'string' ? response.answer.trim() : '';
  const updatedAt = (response && response.updatedAt) || (isTarget ? instruction.createdAt : null);
  const updatedBy = response && response.updatedBy ? response.updatedBy : '';
  const highlighted = state.compareHighlightId === member.id;
  const highlightClass = highlighted ? ' is-highlighted' : '';
  const isAnswered = Boolean(answer);

  let badgeLabel = statusMeta.label;
  let badgeIcon = memberStatusIcon(statusKey);
  let badgeCls = statusMeta.cls;
  if (isAnswered) {
    badgeLabel = '답변 완료';
    badgeIcon = '✅';
    badgeCls = 'mstatus-done';
  } else if (statusKey === 'working') {
    badgeLabel = '작업중';
    badgeIcon = '⚡';
  } else if (statusKey === 'done') {
    badgeLabel = '답변완료';
    badgeIcon = '✅';
  } else {
    badgeLabel = '대기중';
    badgeIcon = '⏳';
  }

  const collapsed = isAnswered && isTarget && isCardCollapsed(instruction.id, member.id);
  const statusBadge = isTarget
    ? h(
        'span',
        { class: `badge member-status slot-status-badge ${badgeCls}` },
        h('span', { class: 'cm-status-icon', 'aria-hidden': 'true' }, badgeIcon),
        badgeLabel,
      )
    : h('span', { class: 'badge member-status mstatus-off' }, '대상 아님');

  const header = h(
    'header',
    { class: 'slot-head' },
    h('span', { class: 'slot-avatar', 'aria-hidden': 'true' }, member.emoji),
    h(
      'div',
      { class: 'slot-title' },
      h(
        'div',
        { class: 'slot-name-row' },
        h('h3', {}, member.name),
        autoBadgeNode(member, 'slot-auto-badge'),
      ),
      h('p', { class: 'slot-role' }, member.role),
    ),
    isAnswered && isTarget
      ? h(
          'div',
          { class: 'slot-head-actions' },
          statusBadge,
          collapseToggleButton(instruction, member, collapsed),
        )
      : statusBadge,
  );

  if (!isTarget) {
    const relayCta = relaySlotButton(member, instruction, statusKey);
    return h(
      'article',
      {
        class: `compare-slot is-off is-off-slot${highlightClass}`,
        dataset: { memberId: member.id },
        'aria-current': highlighted ? 'true' : undefined,
        style: memberStyle(member),
      },
      header,
      h('p', { class: 'slot-off' }, '이 지시의 대상이 아니에요.'),
      relayCta ? h('div', { class: 'slot-off-actions' }, relayCta) : null,
    );
  }

  const statusSelect = h(
    'select',
    {
      class: `slot-status-select ${statusMeta.cls}`,
      'aria-label': `${member.name} 슬롯 상태 변경`,
      on: {
        change: (event) => updateSlotStatus(instruction.id, member.id, event.target.value),
      },
    },
    ...Object.entries(MEMBER_STATUS).map(([key, meta]) => h('option', { value: key }, meta.label)),
  );
  statusSelect.value = statusKey;

  if (!isAnswered) {
    // 빈 슬롯은 콤팩트하게 — 답변이 있는 카드가 눈에 띄도록
    return h(
      'article',
      {
        class: `compare-slot is-empty-slot mstatus-${statusKey}${highlightClass}`,
        dataset: { memberId: member.id },
        'aria-current': highlighted ? 'true' : undefined,
        style: memberStyle(member),
      },
      header,
      h(
        'div',
        { class: 'slot-empty-row' },
        h(
          'p',
          { class: 'slot-empty-short' },
          statusKey === 'working' ? '⚡ 작업 중 · 아직 답변이 없어요' : '아직 답변이 없어요',
        ),
        h(
          'div',
          { class: 'slot-empty-actions' },
          relaySlotButton(member, instruction, statusKey),
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary btn-xs slot-direct-btn',
              on: { click: () => openMemberDialog(member.id, instruction.id) },
            },
            '✍️ 직접 입력',
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-ghost btn-xs slot-copy-btn',
              title: `${member.name}에 붙여넣을 지시문 복사`,
              'aria-label': `${member.name}용 지시문 복사`,
              on: { click: () => copyMemberPrompt(member.id, instruction.id) },
            },
            '📋',
          ),
        ),
      ),
      h(
        'div',
        { class: 'slot-actions slot-actions-compact' },
        statusSelect,
        h('span', { class: 'slot-meta slot-meta-inline' }, timeNode(updatedAt, '')),
      ),
    );
  }

  // 답변이 있는 카드 — 크게, 또렷하게
  return h(
    'article',
    {
      class: `compare-slot has-answer mstatus-${statusKey}${highlightClass}${collapsed ? ' is-collapsed' : ''}`,
      dataset: { memberId: member.id },
      'aria-current': highlighted ? 'true' : undefined,
      style: memberStyle(member),
    },
    header,
    h(
      'div',
      { class: 'slot-answer' },
      h('div', { class: 'slot-answer-text md-rich' }, buildAnswerContent(answer)),
    ),
    h(
      'div',
      { class: 'slot-meta' },
      h('span', {}, '업데이트 ', timeNode(updatedAt, '')),
      updatedBy ? h('span', {}, '· ', updatedBy) : null,
      h('span', { class: 'slot-char-count' }, `${answer.length.toLocaleString('ko-KR')}자`),
    ),
    h(
      'div',
      { class: 'slot-actions' },
      statusSelect,
      h(
        'div',
        { class: 'slot-buttons' },
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-ghost btn-xs slot-copy-btn',
            title: `${member.name}에 붙여넣을 지시문 복사`,
            'aria-label': `${member.name}용 지시문 복사`,
            on: { click: () => copyMemberPrompt(member.id, instruction.id) },
          },
          '📋',
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'btn btn-primary btn-xs',
            on: { click: () => openMemberDialog(member.id, instruction.id) },
          },
          '✍️ 답변 수정',
        ),
      ),
    ),
  );
}

function renderCompareTabs(all, selectedId) {
  const host = $('#compareTabs');
  if (!host) return;
  if (!all.length) {
    host.replaceChildren();
    return;
  }
  host.replaceChildren(
    ...all.map((ins) => {
      const targets = targetsOf(ins);
      const stats = responseStats(ins);
      const active = ins.id === selectedId;
      return h(
        'button',
        {
          type: 'button',
          class: `compare-tab${active ? ' is-active' : ''}${stats.done > 0 ? ' has-answer' : ''}`,
          role: 'tab',
          'aria-selected': String(active),
          title: ins.text,
          on: { click: () => selectInstruction(ins.id) },
        },
        h('span', { class: 'compare-tab-emojis', 'aria-hidden': 'true' }, targets.map((member) => member.emoji).join('') || '—'),
        h('span', { class: 'compare-tab-text' }, excerpt(ins.text, 34)),
        h('span', { class: 'compare-tab-progress' }, `${stats.done}/${stats.total}`),
        h('span', { class: 'compare-tab-time' }, timeNode(ins.createdAt, '')),
      );
    }),
  );
}

function syncCompareControls() {
  const card = $('#compareCard');
  if (card) card.classList.toggle('is-large', Boolean(state.compareLarge));
  for (const btn of $$('[data-compare-filter]')) {
    btn.setAttribute('aria-selected', String(btn.dataset.compareFilter === state.compareFilter));
  }
  const largeBtn = $('#compareLargeBtn');
  if (largeBtn) {
    largeBtn.setAttribute('aria-pressed', String(Boolean(state.compareLarge)));
    largeBtn.classList.toggle('is-active', Boolean(state.compareLarge));
    largeBtn.textContent = state.compareLarge ? '🔍 작게 보기' : '🔍 크게 보기';
  }
}

/* 필터 칩에 숫자를 붙여 ‘답변 있는 AI만’을 바로 고를 수 있게 한다 */
function renderCompareCounts(instruction) {
  const allCount = $('#compareAllCount');
  const answeredCount = $('#compareAnsweredCount');
  const copyBtn = $('#copyAnswersBtn');
  const crossBtn = $('#crossVerifyBtn');
  if (!instruction) {
    if (allCount) allCount.textContent = '0';
    if (answeredCount) answeredCount.textContent = '0';
    if (copyBtn) {
      copyBtn.disabled = true;
      copyBtn.innerHTML = '<span aria-hidden="true">📋</span> 답변만 모아 복사';
    }
    if (crossBtn) {
      crossBtn.disabled = true;
      crossBtn.classList.remove('is-running');
      crossBtn.innerHTML = '<span aria-hidden="true">🤝</span> AI 상호검증';
    }
    return;
  }
  const roster = getActiveRoster();
  const baseVisible = roster;
  const stats = answeredStats(instruction);
  if (allCount) allCount.textContent = String(baseVisible.length);
  if (answeredCount) answeredCount.textContent = String(stats.answered);
  if (copyBtn) {
    copyBtn.disabled = stats.answered === 0;
    copyBtn.innerHTML = `<span aria-hidden="true">📋</span> 답변만 모아 복사${stats.answered ? ` <span class="compare-copy-count">${stats.answered}</span>` : ''}`;
  }
  if (crossBtn) {
    const plan = crossReviewPlan(instruction);
    const running = isCrossReviewRunning(instruction.id);
    crossBtn.disabled = running || !plan.ready;
    crossBtn.classList.toggle('is-running', running);
    crossBtn.innerHTML = running
      ? '<span aria-hidden="true">⏳</span> 검증 중…'
      : '<span aria-hidden="true">🤝</span> AI 상호검증';
    if (running) {
      crossBtn.title = 'AI들이 서로의 답변을 검증하고 있어요';
    } else if (plan.answered < CROSS_REVIEW_MIN_ANSWERS) {
      crossBtn.title = `AI 답변이 ${CROSS_REVIEW_MIN_ANSWERS}개 이상 모이면 서로 검증할 수 있어요`;
    } else if (plan.reviewers.length === 0) {
      crossBtn.title = '자동 답변 AI(제미나이·그록·오픈라우터) 중 답한 AI가 있어야 해요';
    } else {
      crossBtn.title = `${plan.reviewers.map(({ member }) => member.name).join('·')}가 서로의 답변을 검증하고, 피클이 최종 결론을 써요`;
    }
  }
}

function renderCompare() {
  const box = $('#compareInstruction');
  const grid = $('#compareGrid');
  const progress = $('#compareProgress');
  if (!box || !grid) return;

  syncCompareControls();

  const all = sortInstructionsDesc(instructionList());
  if (all.length === 0) {
    if (progress) progress.textContent = `0/${getActiveRoster().length}`;
    box.replaceChildren();
    renderCompareTabs([], null);
    renderCompareCounts(null);
    renderSendStatus();
    const isDemo = state.mode === 'demo' || state.mode === 'demo-fallback';
    const activeCount = getActiveRoster().length;
    grid.replaceChildren(
      h(
        'div',
        { class: 'empty compare-empty' },
        h('div', { class: 'empty-icon', 'aria-hidden': 'true' }, '📢'),
        h('strong', {}, '아직 보낸 지시가 없어요'),
        h('p', {}, `맨 위 ‘통합 지시창’에 지시를 쓰고 대상 AI를 고른 뒤 ‘지시 보내기’를 눌러 보세요. ${activeCount > 0 ? `${activeCount}개 AI의 답변이 여기에 나란히 모여요.` : '켜진 AI들의 답변이 여기에 나란히 모여요.'}`),
        h(
          'div',
          { class: 'empty-actions' },
          isDemo
            ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', on: { click: () => loadSampleData() } }, '예시 지시로 둘러보기')
            : null,
        ),
      ),
    );
    return;
  }

  let selected = state.selectedInstructionId ? all.find((ins) => ins.id === state.selectedInstructionId) : null;
  if (!selected) {
    selected = all[0];
    state.selectedInstructionId = selected.id;
  }

  const targets = targetsOf(selected);
  const stats = responseStats(selected);
  if (progress) progress.textContent = `${stats.done}/${stats.total}`;

  // ‹ 이전 / 다음 › — 최근 지시부터 순서 (0 = 가장 최근)
  const navTotal = all.length;
  const navIndex = Math.max(0, all.findIndex((ins) => ins.id === selected.id));

  renderCompareTabs(all, selected.id);
  renderCompareCounts(selected);
  renderSendStatus();

  box.replaceChildren(
    h(
      'div',
      { class: 'instruction-bubble' },
      h(
        'div',
        { class: 'instruction-bubble-head' },
        h(
          'div',
          { class: 'instruction-bubble-main' },
          h('span', { class: 'instruction-badge' }, '📌 선택한 지시'),
          h(
            'span',
            { class: 'instruction-targets', title: `대상: ${targets.map((member) => member.name).join(', ') || '없음'}` },
            targets.map((member) => member.emoji).join(' ') || '—',
          ),
          h(
            'span',
            { class: 'instruction-by' },
            `${selected.createdBy || '—'} · `,
            timeNode(selected.createdAt, ''),
          ),
        ),
        h(
          'div',
          { class: 'instruction-actions' },
          h(
            'div',
            { class: 'instruction-nav', role: 'group', 'aria-label': '같은 AI의 이전·다음 지시 답변' },
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-ghost btn-xs instruction-nav-btn',
                disabled: navIndex >= navTotal - 1,
                title: '이전(더 오래된) 지시 답변',
                'aria-label': '이전(더 오래된) 지시 답변 보기',
                on: { click: () => stepInstruction(1, currentCompareMemberId()) },
              },
              '‹ 이전',
            ),
            h(
              'span',
              { class: 'instruction-nav-pos', title: `최근 지시부터 ${navIndex + 1}/${navTotal}`, 'aria-live': 'polite' },
              `${navIndex + 1}/${navTotal}`,
            ),
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-ghost btn-xs instruction-nav-btn',
                disabled: navIndex <= 0,
                title: '다음(더 최신) 지시 답변',
                'aria-label': '다음(더 최신) 지시 답변 보기',
                on: { click: () => stepInstruction(-1, currentCompareMemberId()) },
              },
              '다음 ›',
            ),
          ),
          h(
            'button',
            {
              type: 'button',
              class: 'btn btn-primary btn-sm instruction-copy-btn',
              on: { click: () => copyInstructionText(selected.id) },
            },
            '📋 지시문 복사',
          ),
        ),
      ),
      h('p', { class: 'instruction-text' }, selected.text),
      h(
        'div',
        { class: 'instruction-meta' },
        h('span', {}, `대상 ${targets.length}개 AI`),
        h('span', {}, `· 답변 완료 ${stats.done}/${stats.total}`),
        stats.working ? h('span', {}, `· 작업중 ${stats.working}`) : null,
        h('span', { class: 'instruction-meta-hint' }, '지시문을 복사해 각 AI 창에 붙여넣고, 결과를 ‘직접 입력’에 붙여넣으세요.'),
      ),
    ),
  );

  // ‘답변 있는 AI만’ 필터에서 강조할 멤버의 카드가 숨겨지지 않도록
  if (state.compareFilter === 'answered' && state.compareHighlightId) {
    const hlResponse = getResponse(selected.id, state.compareHighlightId);
    const hlHasAnswer = Boolean(hlResponse && typeof hlResponse.answer === 'string' && hlResponse.answer.trim());
    if (!hlHasAnswer) {
      state.compareFilter = 'all';
      syncCompareControls();
    }
  }

  const baseVisible = getActiveRoster();

  if (baseVisible.length === 0) {
    renderSendStatus();
    grid.replaceChildren(
      h(
        'div',
        { class: 'empty compare-empty' },
        h('div', { class: 'empty-icon', 'aria-hidden': 'true' }, '🤖'),
        h('strong', {}, '켜진 AI 멤버가 없어요'),
        h('p', {}, 'AI 상태 바의 ‘멤버 관리’에서 멤버를 켜면 여기에 답변 슬롯이 나타나요.'),
      ),
    );
    return;
  }

  let visible = baseVisible;
  if (state.compareFilter === 'answered') {
    visible = baseVisible.filter((member) => {
      if (!(selected.targets && selected.targets[member.id])) return false;
      const response = getResponse(selected.id, member.id);
      return Boolean(response && typeof response.answer === 'string' && response.answer.trim());
    });
  }

  if (visible.length === 0) {
    renderSendStatus();
    grid.replaceChildren(
      h(
        'div',
        { class: 'empty compare-empty compare-empty-filtered' },
        h('div', { class: 'empty-icon', 'aria-hidden': 'true' }, '✅'),
        h('strong', {}, '이 지시에는 아직 답변이 있는 AI가 없어요'),
        h('p', {}, '빈 슬롯에서 ‘직접 입력’을 눌러 AI가 돌려준 답변을 남겨 보세요.'),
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
                  state.compareFilter = 'all';
                  renderCompare();
                },
              },
            },
            '전체 비교로 보기',
          ),
        ),
      ),
    );
    return;
  }

  grid.replaceChildren(...visible.map((member) => renderCompareSlot(selected, member)));
  renderSendStatus();
}

async function updateSlotStatus(instructionId, memberId, status) {
  if (!state.backend || !MEMBER_STATUS[status]) return;
  const member = getMemberById(memberId);
  if (!member) return;
  try {
    await state.backend.setResponse(instructionId, memberId, {
      status,
      updatedAt: state.backend.now(),
      updatedBy: state.profile ? state.profile.name : '익명',
    });
    clearBackendFailure();
    await recordActivity();
    showToast(`${member.name} 상태를 ‘${MEMBER_STATUS[status].label}’(으)로 바꿨어요.`);
  } catch (error) {
    handleBackendError(error);
    renderCompare();
  }
}

function renderHistory() {
  const list = $('#historyList');
  const count = $('#historyCount');
  const pager = $('#historyPager');
  if (!list) return;

  const all = sortInstructionsDesc(instructionList());
  if (count) count.textContent = String(all.length);

  const renderPager = (info) => {
    if (!pager) return;
    if (!info || info.total === 0) {
      pager.replaceChildren();
      pager.hidden = true;
      return;
    }
    pager.hidden = false;
    const pageBtn = (page, label, opts = {}) =>
      h(
        'button',
        {
          type: 'button',
          class: `history-page-btn${opts.current ? ' is-current' : ''}${opts.nav ? ' is-nav' : ''}`,
          'aria-label': opts.ariaLabel || `${page}페이지 보기`,
          'aria-current': opts.current ? 'page' : undefined,
          disabled: Boolean(opts.disabled),
          on: { click: () => goToHistoryPage(page) },
        },
        label,
      );

    const numbers = [];
    const total = info.totalPages;
    const current = info.page;
    const push = (page) => numbers.push(pageBtn(page, String(page), { current: page === current }));
    if (total <= 7) {
      for (let page = 1; page <= total; page += 1) push(page);
    } else {
      const startPage = Math.max(1, Math.min(current - 2, total - 4));
      const endPage = Math.min(total, startPage + 4);
      if (startPage > 1) {
        push(1);
        if (startPage > 2) numbers.push(h('span', { class: 'history-page-gap', 'aria-hidden': 'true' }, '…'));
      }
      for (let page = startPage; page <= endPage; page += 1) push(page);
      if (endPage < total) {
        if (endPage < total - 1) numbers.push(h('span', { class: 'history-page-gap', 'aria-hidden': 'true' }, '…'));
        push(total);
      }
    }

    pager.replaceChildren(
      h('span', { class: 'history-pager-summary' }, `총 ${info.total}건 · ${info.page}/${info.totalPages} 페이지`),
      h(
        'div',
        { class: 'history-pager-nav', role: 'group', 'aria-label': '지시 기록 페이지 이동' },
        pageBtn(info.page - 1, '‹ 이전', { nav: true, disabled: info.page <= 1, ariaLabel: '이전 페이지' }),
        ...numbers,
        pageBtn(info.page + 1, '다음 ›', { nav: true, disabled: info.page >= info.totalPages, ariaLabel: '다음 페이지' }),
      ),
    );
  };

  if (all.length === 0) {
    state.historyPage = 1;
    state.historyTotalSeen = 0;
    list.replaceChildren(
      h(
        'li',
        { class: 'empty' },
        h('div', { class: 'empty-icon', 'aria-hidden': 'true' }, '🗂️'),
        h('strong', {}, '아직 지시 기록이 없어요'),
        h('p', {}, '통합 지시창에서 첫 지시를 보내면 여기에 차곡차곡 쌓여요.'),
      ),
    );
    renderPager(null);
    return;
  }

  const totalPages = Math.max(1, Math.ceil(all.length / HISTORY_PAGE_SIZE));
  const selectedId = state.selectedInstructionId || (all[0] && all[0].id);

  // 새 지시가 쌓이면 1페이지(최신), 다른 지시를 고르면 그 지시가 있는 페이지로 따라간다
  if (all.length > state.historyTotalSeen) state.historyPage = 1;
  if (selectedId && selectedId !== state.historySelectionId) {
    const index = all.findIndex((ins) => ins.id === selectedId);
    if (index >= 0) state.historyPage = Math.floor(index / HISTORY_PAGE_SIZE) + 1;
  }
  state.historyTotalSeen = all.length;
  state.historySelectionId = selectedId;
  if (!Number.isFinite(state.historyPage)) state.historyPage = 1;
  state.historyPage = Math.min(Math.max(1, Math.trunc(state.historyPage)), totalPages);

  const startIndex = (state.historyPage - 1) * HISTORY_PAGE_SIZE;
  const pageItems = all.slice(startIndex, startIndex + HISTORY_PAGE_SIZE);

  list.replaceChildren(
    ...pageItems.map((ins) => {
      const targets = targetsOf(ins);
      const stats = responseStats(ins);
      const active = ins.id === selectedId;
      const progressLabel = stats.total > 0 ? `답변 ${stats.done}/${stats.total}` : '대상 없음';
      return h(
        'li',
        { class: `history-item${active ? ' is-active' : ''}` },
        h(
          'button',
          {
            type: 'button',
            class: 'history-select',
            'aria-pressed': String(active),
            on: { click: () => selectInstruction(ins.id) },
          },
          h(
            'div',
            { class: 'history-top' },
            h(
              'span',
              {
                class: 'history-targets',
                'aria-label': `대상: ${targets.map((member) => member.name).join(', ') || '없음'}`,
              },
              targets.map((member) => member.emoji).join(' ') || '—',
            ),
            h('span', { class: 'history-progress' }, progressLabel),
            timeNode(ins.createdAt, 'history-time'),
          ),
          h('p', { class: 'history-text' }, excerpt(ins.text, 90)),
          h(
            'div',
            { class: 'history-meta' },
            `${ins.createdBy || '알 수 없음'} · 대상 ${targets.map((member) => member.name).join(', ') || '없음'}`,
          ),
        ),
        h(
          'button',
          {
            type: 'button',
            class: 'icon-btn danger history-delete',
            title: '지시 삭제',
            'aria-label': `‘${excerpt(ins.text, 20)}’ 지시 삭제`,
            on: { click: () => confirmDeleteInstruction(ins) },
          },
          '🗑️',
        ),
      );
    }),
  );

  renderPager({ page: state.historyPage, totalPages, total: all.length });
}

function goToHistoryPage(page) {
  const all = sortInstructionsDesc(instructionList());
  const totalPages = Math.max(1, Math.ceil(all.length / HISTORY_PAGE_SIZE));
  const next = Math.min(Math.max(1, Math.trunc(page) || 1), totalPages);
  if (next === state.historyPage) return;
  state.historyPage = next;
  renderHistory();
  // 페이지를 넘겨도 지시 기록 상단 위치를 유지한다
  const section = $('#historySection');
  if (section) {
    const rect = section.getBoundingClientRect();
    try {
      section.scrollIntoView({ behavior: 'smooth', block: rect.top < 0 ? 'start' : 'nearest' });
    } catch (error) {
      section.scrollIntoView();
    }
  }
  showToast(`🗂️ 지시 기록 ${next}/${totalPages} 페이지`, 'info', { duration: 1200 });
}

async function confirmDeleteInstruction(instruction) {
  if (!state.backend) return;
  const ok = window.confirm(
    `이 지시와 AI들의 답변을 모두 삭제할까요?\n\n“${excerpt(instruction.text, 60)}”`,
  );
  if (!ok) return;
  try {
    await state.backend.deleteInstruction(instruction.id);
    if (state.selectedInstructionId === instruction.id) state.selectedInstructionId = null;
    clearBackendFailure();
    await recordActivity();
    showToast('지시를 삭제했어요.');
    renderAll();
  } catch (error) {
    handleBackendError(error);
  }
}

/* --------------------------------------------------------------------------
   AI 멤버 슬롯 다이얼로그 (역할 · 상태 · 답변 저장)
   -------------------------------------------------------------------------- */
function openMemberDialog(memberId, instructionId = undefined) {
  const member = getMemberById(memberId);
  if (!member) return;
  const dialog = $('#memberDialog');
  if (!dialog) return;

  let instruction = null;
  if (instructionId === undefined || instructionId === null) {
    instruction = getLatestInstructionForMember(memberId);
  } else {
    instruction = getInstructionById(instructionId);
  }
  state.memberDialog = { memberId: member.id, instructionId: instruction ? instruction.id : null };

  const emojiNode = $('#memberDialogEmoji');
  emojiNode.textContent = member.emoji;
  emojiNode.style.setProperty('--member-color', member.color);
  emojiNode.style.setProperty('--member-soft', member.soft);
  $('#memberDialogTitle').textContent = `${member.name} 슬롯`;

  const instructionBox = $('#memberDialogInstruction');
  if (instruction) {
    const targets = targetsOf(instruction);
    instructionBox.replaceChildren(
      h(
        'div',
        { class: 'mini-instruction' },
        h('span', { class: 'mini-label' }, '이 슬롯에 배정된 지시'),
        h('p', { class: 'mini-text' }, instruction.text),
        h(
          'span',
          { class: 'mini-meta' },
          `보낸 사람 ${instruction.createdBy || '—'} · ${relativeTime(instruction.createdAt)} · 대상 ${targets.map((m) => m.name).join(', ') || '없음'}`,
        ),
      ),
    );
  } else {
    instructionBox.replaceChildren(
      h(
        'div',
        { class: 'mini-empty' },
        '아직 이 AI에게 배정된 지시가 없어요. 위 통합 지시창에서 지시를 보내면 상태와 답변을 남길 수 있어요.',
      ),
    );
  }

  $('#memberRoleInput').value = member.role;

  const response = instruction ? getResponse(instruction.id, member.id) : null;
  const status = response && MEMBER_STATUS[response.status] ? response.status : 'idle';
  for (const input of $$('input[name="memberStatus"]')) {
    input.checked = input.value === status;
    input.disabled = !instruction;
  }
  const answerInput = $('#memberAnswerInput');
  answerInput.value = response && typeof response.answer === 'string' ? response.answer : '';
  answerInput.disabled = !instruction;
  $('#copyMemberPromptDialogBtn').disabled = !instruction;
  $('#memberDialogHint').textContent = instruction
    ? 'AI 창에서 받은 답변을 그대로 붙여넣어도 좋아요. 상태를 ‘답변완료’로 바꾸고 저장해 주세요.'
    : '지시가 생기면 상태와 답변을 저장할 수 있어요. 지금은 담당 역할만 바꿀 수 있어요.';

  const meta = $('#memberDialogMeta');
  if (response && response.updatedAt) {
    meta.textContent = `최근 저장: ${relativeTime(response.updatedAt)}${response.updatedBy ? ` · ${response.updatedBy}` : ''}`;
  } else {
    meta.textContent = instruction ? '아직 저장된 답변이 없어요.' : '';
  }
  $('#memberSubmitBtn').textContent = instruction ? '저장' : '역할 저장';

  if (!dialog.open) dialog.showModal();
  window.setTimeout(() => {
    const roleInput = $('#memberRoleInput');
    if (roleInput && !instruction) roleInput.focus();
  }, 30);
}

async function handleMemberSubmit(event) {
  event.preventDefault();
  if (!state.backend) {
    showToast('아직 연결 준비 중이에요. 잠시 후 다시 시도해 주세요.', 'error');
    return;
  }
  const { memberId, instructionId } = state.memberDialog;
  const member = getMemberById(memberId);
  if (!member) {
    $('#memberDialog').close();
    showToast('이 멤버는 더 이상 없어요.', 'error');
    return;
  }

  const roleInput = $('#memberRoleInput').value.trim().replace(/\s+/g, ' ').slice(0, 30);
  const nextRole = roleInput || member.defaultRole;
  const storedMeta = state.members && state.members[member.id] && typeof state.members[member.id] === 'object' ? state.members[member.id] : {};
  const storedRole = typeof storedMeta.role === 'string' ? storedMeta.role.trim() : '';
  const currentRole = storedRole || member.defaultRole;

  try {
    if (nextRole !== currentRole) {
      await state.backend.updateMember(member.id, { role: nextRole });
    }
    if (instructionId) {
      const statusInput = $('input[name="memberStatus"]:checked');
      const status = statusInput && MEMBER_STATUS[statusInput.value] ? statusInput.value : 'idle';
      const answer = $('#memberAnswerInput').value.trim().slice(0, MAX_ANSWER_LENGTH);
      await state.backend.setResponse(instructionId, member.id, {
        status,
        answer,
        updatedAt: state.backend.now(),
        updatedBy: state.profile ? state.profile.name : '익명',
      });
    }
    clearBackendFailure();
    await recordActivity();
    $('#memberDialog').close();
    showToast(instructionId ? `${member.name} 슬롯을 저장했어요.` : '멤버 역할을 저장했어요.');
  } catch (error) {
    handleBackendError(error);
  }
}

/* --------------------------------------------------------------------------
   AI 멤버 관리 (켜기/끄기 · 커스텀 멤버 추가/삭제)
   -------------------------------------------------------------------------- */
function renderManageList() {
  const list = $('#manageMemberList');
  if (!list) return;
  const roster = getRoster();
  list.replaceChildren(
    ...roster.map((member) => {
      const toggle = h('input', {
        type: 'checkbox',
        checked: member.enabled,
        'aria-label': `${member.name} 사용`,
        on: { change: (event) => toggleMemberEnabled(member.id, event.target.checked) },
      });
      return h(
        'li',
        { class: `manage-item${member.enabled ? '' : ' is-off'}`, style: memberStyle(member) },
        h('span', { class: 'member-avatar sm', 'aria-hidden': 'true' }, member.emoji),
        h(
          'div',
          { class: 'manage-info' },
          h(
            'div',
            { class: 'manage-name-row' },
            h('span', { class: 'manage-name' }, member.name),
            h('span', { class: `mini-tag${member.custom ? ' custom' : ''}` }, member.custom ? '커스텀' : '기본'),
            member.enabled ? null : h('span', { class: 'mini-tag' }, '꺼짐'),
          ),
          h('p', { class: 'manage-role' }, `${member.role} · ${member.enabled ? '지시 대상에 포함' : '지시 대상에서 제외'}`),
        ),
        h(
          'label',
          { class: 'switch', title: member.enabled ? '사용 중 · 눌러서 끄기' : '꺼짐 · 눌러서 켜기' },
          toggle,
          h('span', { class: 'switch-track' }, h('span', { class: 'switch-thumb' })),
        ),
        member.custom
          ? h(
              'button',
              {
                type: 'button',
                class: 'icon-btn danger',
                title: '커스텀 멤버 삭제',
                'aria-label': `${member.name} 삭제`,
                on: { click: () => confirmDeleteCustomMember(member) },
              },
              '🗑️',
            )
          : null,
      );
    }),
  );
}

function openManageDialog() {
  renderManageList();
  const dialog = $('#manageDialog');
  if (!dialog) return;
  if (!dialog.open) dialog.showModal();
  window.setTimeout(() => {
    const nameInput = $('#newMemberName');
    if (nameInput) nameInput.focus();
  }, 30);
}

async function toggleMemberEnabled(memberId, enabled) {
  if (!state.backend) {
    showToast('아직 연결 준비 중이에요. 잠시 후 다시 시도해 주세요.', 'error');
    return;
  }
  const member = getMemberById(memberId);
  if (!member) return;
  try {
    await state.backend.updateMember(memberId, { enabled: Boolean(enabled) });
    clearBackendFailure();
    await recordActivity();
    showToast(`${member.name} 멤버를 ${enabled ? '켰어요' : '껐어요'}.`);
  } catch (error) {
    handleBackendError(error);
    renderManageList();
  }
}

async function confirmDeleteCustomMember(member) {
  if (!state.backend) return;
  const ok = window.confirm(
    `‘${member.name}’ 커스텀 멤버를 삭제할까요?\nAI 멤버 보드·지시 대상·비교 화면에서 사라져요.`,
  );
  if (!ok) return;
  try {
    await state.backend.deleteCustomMember(member.id);
    clearBackendFailure();
    await recordActivity();
    showToast(`‘${member.name}’ 멤버를 삭제했어요.`);
  } catch (error) {
    handleBackendError(error);
  }
}

async function handleAddMemberSubmit(event) {
  event.preventDefault();
  if (!state.backend) {
    showToast('아직 연결 준비 중이에요. 잠시 후 다시 시도해 주세요.', 'error');
    return;
  }
  const nameInput = $('#newMemberName');
  const name = nameInput.value.trim().replace(/\s+/g, ' ').slice(0, 20);
  if (!name) {
    markInvalid(nameInput);
    showToast('새 멤버 이름을 입력해 주세요.', 'error');
    nameInput.focus();
    return;
  }
  if (getRoster().length >= MAX_MEMBERS) {
    showToast(`멤버는 최대 ${MAX_MEMBERS}개까지 둘 수 있어요.`, 'error');
    return;
  }
  const emojiRaw = $('#newMemberEmoji').value.trim();
  const emoji = emojiRaw ? Array.from(emojiRaw)[0] : '🤖';
  const role = $('#newMemberRole').value.trim().replace(/\s+/g, ' ').slice(0, 30) || '커스텀 AI';

  try {
    await state.backend.addCustomMember({ name, emoji, role });
    clearBackendFailure();
    await recordActivity();
    nameInput.value = '';
    $('#newMemberEmoji').value = '';
    $('#newMemberRole').value = '';
    nameInput.classList.remove('is-invalid');
    showToast(`‘${name}’ 멤버를 추가했어요.`);
  } catch (error) {
    handleBackendError(error);
  }
}

/* --------------------------------------------------------------------------
   합동 메모 · 브리핑 피드
   -------------------------------------------------------------------------- */
function noteList() {
  return Object.entries(state.notes || {})
    .filter(([, note]) => note && typeof note === 'object' && typeof note.text === 'string' && note.text.trim())
    .map(([id, note]) => ({ ...note, id }));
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
  if (!state.backend) {
    showToast('아직 연결 준비 중이에요. 잠시 후 다시 시도해 주세요.', 'error');
    return;
  }
  const textarea = $('#noteText');
  const text = textarea.value.trim();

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
   예시 데이터 (로컬 데모에서 둘러보기)
   -------------------------------------------------------------------------- */
async function loadSampleData() {
  if (!state.backend) return;
  const now = state.backend.now();
  const minute = 60_000;
  const active = getActiveRoster();
  const targets = {};
  for (const member of active) targets[member.id] = true;

  const sampleInstruction = {
    text: '이번 주 팀 회의를 위한 1페이지 브리핑 초안을 만들어 줘. 핵심 이슈 3가지와 다음 주 할 일을 포함해.',
    targets,
    createdBy: state.profile ? state.profile.name : '합동 비서실',
    createdById: state.clientId,
    createdAt: now - 8 * minute,
  };

  const answersByMember = {
    pickle: {
      status: 'done',
      answer:
        '핵심 이슈 1) 이번 주 마감 일정 정리\n2) 다음 주 회의 준비물 확인\n3) 공유 할 일 우선순위 조정\n\n다음 주 할 일: 월요일 브리핑 초안 공유, 수요일 진행 상황 점검.',
      updatedBy: '피클',
      updatedAt: now - 6 * minute,
    },
    gemini: {
      status: 'done',
      answer:
        '관련 자료를 조사해 보니 이번 주 이슈는 일정 조율, 예산 확인, 산출물 공유 순으로 정리하면 좋아요. 참고할 만한 공식 안내 링크도 함께 정리해 두었습니다.',
      updatedBy: '제미나이',
      updatedAt: now - 5 * minute,
    },
    gpt: {
      status: 'working',
      answer: '',
      updatedBy: '지피티',
      updatedAt: now - 3 * minute,
    },
    claude: {
      status: 'done',
      answer:
        '초안의 논리 흐름을 점검해 주세요. ‘핵심 이슈 → 근거 → 다음 할 일’ 순서로 세 줄씩만 정리하면 1페이지에 딱 맞습니다. 표현은 결론부터 쓰는 게 좋아요.',
      updatedBy: '클로드',
      updatedAt: now - 4 * minute,
    },
    perplexity: {
      status: 'done',
      answer:
        '최신 자료 기준으로 확인한 결과, 이번 주 주요 키워드는 ‘일정 조율’, ‘예산 점검’, ‘산출물 공유’예요. 출처를 각 항목 옆에 짧게 적어 두면 브리핑이 더 신뢰감 있어 보입니다.',
      updatedBy: '퍼플렉시티',
      updatedAt: now - 2 * minute,
    },
    muse: {
      status: 'idle',
      answer: '',
      updatedBy: '',
      updatedAt: now - 8 * minute,
    },
  };

  try {
    const id = await state.backend.addInstruction(sampleInstruction);
    for (const member of active) {
      const sample = answersByMember[member.id] || {
        status: 'idle',
        answer: '',
        updatedBy: '',
        updatedAt: now - 8 * minute,
      };
      await state.backend.setResponse(id, member.id, sample);
    }
    await state.backend.addNote({
      kind: 'notice',
      text: '합동 비서실 사용법: 통합 지시창에 지시를 쓰고 대상 AI를 고른 뒤 ‘한 번에 지시하기’를 누르면 선택한 AI 슬롯에 동시에 배정돼요.',
      author: '합동 비서실',
      authorId: 'sample',
      authorOwner: '',
      createdAt: now - 12 * minute,
    });
    await state.backend.addNote({
      kind: 'brief',
      text: '각 AI 창에는 ‘지시문 복사’ 버튼으로 만든 지시문을 붙여넣고, 돌아온 답변을 ‘답변 작성’에 붙여넣으면 비교 화면에 나란히 모여요.',
      author: '합동 비서실',
      authorId: 'sample',
      authorOwner: '',
      createdAt: now - 10 * minute,
    });
    state.selectedInstructionId = id;
    clearBackendFailure();
    await recordActivity();
    showToast('예시 지시와 답변을 채워 넣었어요.');
    renderAll();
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

  await pushPresence();
  showToast('프로필을 저장했어요.');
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
      h('strong', {}, state.firebaseIsDefault ? '현재 상태: Firebase 실시간 모드 (합동 비서실 기본 DB)' : '현재 상태: Firebase 실시간 모드'),
      h('br'),
      '연결 주소: ',
      h('span', { class: 'db-url' }, config.databaseURL),
      config.projectId ? ` · 프로젝트 ${config.projectId}` : '',
      h('br'),
      '방 코드: ',
      h('strong', {}, state.room),
      state.firebaseIsDefault
        ? h(
            'p',
            { class: 'hint' },
            '설정을 넣지 않아도 기본 DB에 자동으로 연결돼요. 다른 DB 주소를 저장하면 그 주소가 우선하고, ‘로컬 데모로 되돌리기’를 누르면 이 브라우저에서는 다시 연결하지 않아요.',
          )
        : null,
    );
  } else {
    summary.replaceChildren(
      h('strong', {}, '현재 상태: 로컬 데모 모드'),
      h('br'),
      '이 브라우저(localStorage)에만 저장되고 있어요. Firebase Realtime Database를 연결하면 같은 방 코드를 쓰는 피클끼리 지시·답변·메모가 실시간으로 동기화돼요.',
      h('br'),
      '방 코드: ',
      h('strong', {}, state.room),
      isLocalOnlyChosen()
        ? h(
            'p',
            { class: 'hint reload-default' },
            '이 브라우저는 ‘로컬 데모로 되돌리기’를 선택한 상태예요. ',
            h(
              'button',
              {
                type: 'button',
                class: 'btn btn-ghost btn-xs',
                on: {
                  click: () => {
                    storage.remove(LS.firebaseLocalOnly);
                    storage.remove(LS.firebaseConfig);
                    window.location.reload();
                  },
                },
              },
              '기본 DB로 다시 연결',
            ),
          )
        : null,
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
  storage.remove(LS.firebaseLocalOnly);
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
  storage.set(LS.firebaseLocalOnly, LOCAL_ONLY_FLAG);
  storage.remove(LS.firebaseConfig);
  window.location.reload();
}

/* --------------------------------------------------------------------------
   구독 · 초기화
   -------------------------------------------------------------------------- */
/* 새로 도착한 답변을 알아채고 ‘바로 보기’ 토스트를 띄운다 (이번 접속에서 보낸 지시만) */
function notifyFreshAnswers(previous, next) {
  if (!previous || !next) return;
  const fresh = [];
  for (const [instructionId, members] of Object.entries(next)) {
    const before = previous[instructionId];
    if (!before) continue;
    for (const [memberId, response] of Object.entries(members || {})) {
      if (!response || AI_RELAY_MEMBER_IDS.includes(memberId)) continue;
      const answer = typeof response.answer === 'string' ? response.answer.trim() : '';
      if (!answer) continue;
      const old = before[memberId] && typeof before[memberId].answer === 'string' ? before[memberId].answer.trim() : '';
      if (old === answer) continue;
      if (!state.answerWatch.has(instructionId)) continue;
      fresh.push({ instructionId, memberId, updatedAt: response.updatedAt || 0 });
    }
  }
  if (fresh.length === 0) return;
  fresh.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
  const last = fresh[fresh.length - 1];
  const member = getMemberById(last.memberId);
  if (!member) return;
  const label = fresh.length > 1 ? `${member.name} 외 ${fresh.length - 1}개 답변 도착!` : `${member.name} 답변이 도착했어요!`;
  showToast(`✨ ${label}`, 'info', {
    duration: 12_000,
    action: {
      label: '새 답변 바로 보기',
      onClick: () => goToAnswer(last.instructionId, last.memberId),
    },
  });
}

/* --------------------------------------------------------------------------
   🔄 상단 새로고침 — Firebase REST로 방 데이터를 즉시 다시 받아와 그 자리에서 다시 그린다
   (스크롤 위치 유지 · DB 미연결일 때만 페이지를 새로고침)
   -------------------------------------------------------------------------- */
const REFRESH_TIMEOUT_MS = 9_000;
let refreshBusy = false;

function roomRestUrl() {
  const config = state.firebaseConfig;
  if (!config || !config.databaseURL) return null;
  return `${String(config.databaseURL).replace(/\/+$/, '')}/rooms/${encodeURIComponent(state.room)}.json`;
}

async function fetchRoomSnapshot() {
  const url = roomRestUrl();
  if (!url) throw new Error('실시간 DB 주소가 없어요');
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? window.setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS) : null;
  try {
    const response = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      signal: controller ? controller.signal : undefined,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    if (timer) window.clearTimeout(timer);
  }
}

/** REST 스냅숏을 상태에 반영한다. 없는 섹션은 빈 값으로 본다. */
function applyRoomSnapshot(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) return false;
  const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
  const sections = [
    ['instructions', 'instructions'],
    ['responses', 'responses'],
    ['members', 'members'],
    ['notes', 'notes'],
  ];
  for (const [key, stateKey] of sections) state[stateKey] = asObject(snapshot[key]);
  return true;
}

/** 이전 상태에 없던·바뀐 수동 AI 답변을 찾아낸다 (자동 중계 AI는 위젯이 직접 갱신하므로 제외). */
function freshAnswersSince(previous, next) {
  const fresh = [];
  for (const [instructionId, members] of Object.entries(next || {})) {
    const before = (previous && previous[instructionId]) || {};
    for (const [memberId, response] of Object.entries(members || {})) {
      if (!response || AI_RELAY_MEMBER_IDS.includes(memberId)) continue;
      const answer = typeof response.answer === 'string' ? response.answer.trim() : '';
      if (!answer) continue;
      const old = before[memberId] && typeof before[memberId].answer === 'string' ? before[memberId].answer.trim() : '';
      if (old === answer) continue;
      fresh.push({ instructionId, memberId, updatedAt: response.updatedAt || 0 });
    }
  }
  fresh.sort((a, b) => (a.updatedAt || 0) - (b.updatedAt || 0));
  return fresh;
}

function setRefreshBusy(busy) {
  const btn = $('#refreshRoomBtn');
  if (!btn) return;
  btn.classList.toggle('is-busy', Boolean(busy));
  btn.disabled = Boolean(busy);
  btn.setAttribute('aria-busy', busy ? 'true' : 'false');
  const label = $('.refresh-label', btn);
  if (label) label.textContent = busy ? '불러오는 중' : '새로고침';
}

function flashRefreshDone() {
  const btn = $('#refreshRoomBtn');
  if (!btn) return;
  btn.classList.add('is-done');
  window.setTimeout(() => btn.classList.remove('is-done'), 1400);
}

function reloadPageWithNotice(message) {
  showToast(message, 'info', { duration: 1600 });
  window.setTimeout(() => window.location.reload(), 320);
}

async function handleRefreshRoom(event) {
  const btn = $('#refreshRoomBtn');
  if (refreshBusy) return;

  /* Shift+클릭(데스크톱)은 캐시까지 비우는 페이지 새로고침 */
  if (event && event.shiftKey) {
    reloadPageWithNotice('🔄 페이지를 처음부터 새로 불러오는 중이에요…');
    return;
  }

  /* 실시간 DB에 붙어 있지 않으면 페이지를 깨끗하게 다시 연다 */
  if (!state.backend || state.backend.kind !== 'firebase') {
    reloadPageWithNotice('🔄 페이지를 새로 불러오는 중이에요…');
    return;
  }

  refreshBusy = true;
  setRefreshBusy(true);
  const scrollY = window.scrollY || window.pageYOffset || 0;
  const previousResponses = state.responses || {};
  const activeId = state.selectedInstructionId;

  try {
    const snapshot = await fetchRoomSnapshot();
    const nextResponses = snapshot && typeof snapshot.responses === 'object' && snapshot.responses ? snapshot.responses : {};
    const fresh = freshAnswersSince(previousResponses, nextResponses);
    applyRoomSnapshot(snapshot);
    if (activeId && getInstructionById(activeId)) state.selectedInstructionId = activeId;
    renderAll();
    /* 다시 그린 뒤 스크롤 위치를 그대로 되돌린다 */
    window.requestAnimationFrame(() => {
      try {
        window.scrollTo({ top: scrollY, left: 0, behavior: 'auto' });
      } catch {
        window.scrollTo(0, scrollY);
      }
    });

    const last = fresh.length ? fresh[fresh.length - 1] : null;
    const options = { duration: 6_000 };
    if (last) {
      options.duration = 12_000;
      options.action = {
        label: '새 답변 바로 보기',
        onClick: () => goToAnswer(last.instructionId, last.memberId),
      };
    }
    showToast('🔄 최신 답변을 불러왔어요!', 'info', options);
    flashRefreshDone();
  } catch (error) {
    const detail = error && error.name === 'AbortError' ? '응답이 너무 늦어요' : error && error.message ? error.message : '알 수 없는 오류';
    showToast(`🔄 새로고침 실패 · ${detail}`, 'error', {
      duration: 9_000,
      action: { label: '페이지 새로고침', onClick: () => window.location.reload() },
    });
  } finally {
    refreshBusy = false;
    setRefreshBusy(false);
  }
}

function attachBackendSubscriptions() {
  const backend = state.backend;
  if (!backend) return;

  backend.subscribeInstructions((instructions) => {
    state.instructions = instructions || {};
    renderMembers();
    renderCompare();
    renderHistory();
  });

  backend.subscribeResponses((responses) => {
    const previous = state.responses || {};
    state.responses = responses || {};
    renderMembers();
    renderCompare();
    renderHistory();
    notifyFreshAnswers(previous, state.responses);
  });

  backend.subscribeMembers((members) => {
    state.members = members || {};
    pruneHiddenSelection();
    renderMembers();
    renderCompare();
    renderHistory();
    renderTargetPicks();
    const manageDialog = $('#manageDialog');
    if (manageDialog && manageDialog.open) renderManageList();
  });

  backend.subscribeNotes((notes) => {
    state.notes = notes || {};
    renderNotes();
  });

  backend.subscribePresence((presence) => {
    state.presence = presence || {};
    renderPresence();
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
  pruneHiddenSelection();
  renderMyProfile();
  renderComposerAs();
  renderPresence();
  renderTargetPicks();
  renderMembers();
  renderCompare();
  renderHistory();
  renderNotes();
}

/* 3D 히어로를 지나면 나타나는 '맨 위로' 버튼 */
function initBackToTop() {
  const btn = $('#toTopBtn');
  if (!btn) return;
  let ticking = false;

  const update = () => {
    ticking = false;
    const y = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
    const stage = $('#scene-stage');
    const threshold = Math.max(180, stage ? stage.offsetHeight * 0.5 : 260);
    const show = y > threshold;
    if (btn.classList.contains('is-visible') === show) return;
    btn.classList.toggle('is-visible', show);
    btn.setAttribute('aria-hidden', show ? 'false' : 'true');
    btn.tabIndex = show ? 0 : -1;
  };

  const onScroll = () => {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(update);
  };

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  btn.addEventListener('click', () => {
    try {
      btn.blur();
    } catch (error) {
      /* ignore */
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
    if (window.PickleOfficeScene && typeof window.PickleOfficeScene.setView === 'function') {
      window.PickleOfficeScene.setView('overview', { silent: true });
    }
  });
  update();
}

function bindEvents() {
  const on = (selector, eventName, handler) => {
    const node = $(selector);
    if (node) node.addEventListener(eventName, handler);
  };

  on('#refreshRoomBtn', 'click', handleRefreshRoom);
  on('#jumpHistoryBtn', 'click', jumpToHistorySection);
  const aiQuickJumps = $('#aiQuickJumps');
  if (aiQuickJumps) {
    aiQuickJumps.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-ai-jump]');
      if (!btn) return;
      jumpToAutoAiCard(btn.dataset.aiJump);
    });
  }
  on('#openProfileBtn', 'click', openProfileDialog);
  on('#editProfileBtn', 'click', openProfileDialog);
  on('#openDbSettingsBtn', 'click', openDbDialog);
  on('#modeButton', 'click', openDbDialog);
  on('#roomButton', 'click', openRoomDialog);
  on('#openManageBtn', 'click', openManageDialog);

  const compareFilter = $('#compareFilter');
  if (compareFilter) {
    compareFilter.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-compare-filter]');
      if (!btn) return;
      const next = btn.dataset.compareFilter === 'answered' ? 'answered' : 'all';
      if (state.compareFilter === next) return;
      state.compareFilter = next;
      // 사용자가 직접 '답변 있는 AI만'을 고르면 강조 때문에 필터가 되돌아가지 않게 한다
      if (next === 'answered') state.compareHighlightId = null;
      renderCompare();
    });
  }
  on('#compareLargeBtn', 'click', () => {
    state.compareLarge = !state.compareLarge;
    renderCompare();
  });
  on('#copyAnswersBtn', 'click', copyAllAnswers);
  on('#crossVerifyBtn', 'click', () => {
    const instruction = state.selectedInstructionId ? getInstructionById(state.selectedInstructionId) : null;
    if (!instruction) {
      showToast('먼저 비교할 지시를 하나 골라 주세요.', 'error');
      return;
    }
    runCrossVerification(instruction.id).catch((error) => {
      showToast(`상호검증 실패 · ${error && error.message ? error.message : '알 수 없는 오류'}`, 'error');
      state.crossReview = null;
      renderCompare();
    });
  });

  const promptChips = $('#promptChips');
  if (promptChips) {
    promptChips.addEventListener('click', (event) => {
      const chip = event.target.closest('[data-prompt]');
      if (!chip) return;
      insertPromptTemplate(chip.dataset.prompt);
    });
  }

  on('#sendStatusCloseBtn', 'click', () => {
    if (sendStatusHideTimer) {
      window.clearTimeout(sendStatusHideTimer);
      sendStatusHideTimer = null;
    }
    state.sendStatus = null;
    renderSendStatus();
  });
  on('#sendStatusJumpBtn', 'click', () => {
    const info = state.sendStatus;
    if (!info) return;
    const memberId = $('#sendStatusJumpBtn').dataset.memberId || latestAnsweredMemberId(getInstructionById(info.instructionId));
    goToAnswer(info.instructionId, memberId);
  });

  on('#sceneScrollBtn', 'click', () => {
    const main = $('#main');
    if (main && typeof main.scrollIntoView === 'function') main.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // 답변 카드 좌우 스와이프 — 이전/다음 지시 답변
  bindCompareSwipe();

  initBackToTop();

  on('#profileForm', 'submit', handleProfileSubmit);
  on('#memberForm', 'submit', handleMemberSubmit);
  on('#broadcastForm', 'submit', handleBroadcastSubmit);
  on('#noteForm', 'submit', handleNoteSubmit);
  on('#roomForm', 'submit', handleRoomSubmit);
  on('#dbForm', 'submit', handleDbSubmit);
  on('#addMemberForm', 'submit', handleAddMemberSubmit);

  on('#copyInviteBtn', 'click', copyInviteLink);
  on('#copyInviteBtn2', 'click', copyInviteLink);
  on('#disconnectDbBtn', 'click', handleDisconnectDb);

  on('#copyMemberPromptDialogBtn', 'click', () => {
    const { memberId, instructionId } = state.memberDialog;
    if (memberId) copyMemberPrompt(memberId, instructionId);
  });

  on('#selectAllTargets', 'change', (event) => {
    const checked = event.target.checked;
    for (const member of getActiveRoster()) state.targets[member.id] = checked;
    saveTargets();
    const host = $('#targetPicks');
    if (host) {
      for (const input of $$('input[type="checkbox"]', host)) input.checked = checked;
    }
    syncTargetControls();
  });

  /* ⚡ 자동 AI만 — 자동 답변 AI(피클·제미나이·그록)만 한 번에 선택 */
  on('#selectAutoTargetsBtn', 'click', () => {
    const active = getActiveRoster();
    const autoMembers = active.filter((member) => member.auto);
    if (autoMembers.length === 0) {
      showToast('자동 답변 AI가 없어요. 멤버 관리에서 피클·제미나이·그록·오픈라우터를 켜 주세요.', 'error');
      return;
    }
    for (const member of active) state.targets[member.id] = Boolean(member.auto);
    saveTargets();
    renderTargetPicks();
    showToast(`⚡ 자동 AI ${autoMembers.map((member) => member.name).join('·')}만 골랐어요.`);
  });

  on('#instructionText', 'input', updateInstructionCharCount);
  on('#instructionText', 'keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      const form = $('#broadcastForm');
      if (form && typeof form.requestSubmit === 'function') form.requestSubmit();
    }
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
  state.targets = loadTargets(state.room);
  state.clientId = getOrCreateClientId();
  state.profile = loadProfile();
  state.firebaseConfig = loadFirebaseConfig();
  state.firebaseIsDefault = Boolean(state.firebaseConfig) && !hasSavedFirebaseConfig();

  const roomLabel = $('#roomCodeLabel');
  if (roomLabel) roomLabel.textContent = state.room;
  document.title = `합동 비서실 (${state.room}) · Private Salon`;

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
