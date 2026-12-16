/* ==========================================================================
   합동 비서실 · 3D 시티뷰 펜트하우스 (scene.js)
   - Three.js r160 (ES Module + importmap, 빌드 도구 없음)
   - 트와일라잇 스카이라인 너머 유리 커튼월 펜트하우스 안 6(+커스텀) AI 워크스테이션
   - 각 책상: 모니터 · 의자 · 스탠드 조명 · 시그니처 컬러 바닥 링 · 회전하는 글로우 코어
   - HTML 오버레이 홀로그래픽 명판(이름 · 역할 · 실시간 상태)을 매 프레임 3D→2D 투영
   - 하단 카메라 필 바(전체 뷰 / 시티뷰 / AI별)로 부드럽게 카메라 이동
   - app.js 와는 CustomEvent 로만 연결되어, 3D 로딩 실패 시에도 본문 기능은 그대로 동작
   ========================================================================== */

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Reflector } from 'three/addons/objects/Reflector.js';

const EVENT_STATE = 'pickle-office:scene-state';
const EVENT_READY = 'pickle-office:scene-ready';
const EVENT_SELECT = 'pickle-office:scene-select';
const EVENT_MEMBER_PILL = 'pickle-office:member-pill';

const STATUS_LABEL = { idle: '대기 중', working: '작업 중', done: '답변 완료' };
const FALLBACK_COLOR = '#c8a253';
/* 책상 배치 순서 — app.js 의 AI_MEMBERS 순서와 같게 맞춘다(자동 AI 1~4번이 앞줄 왼쪽부터)
   시계 모델은 member.id 기준 WATCH_SPECS 로 따로 매핑되므로 순서가 바뀌어도 각 AI의 롤렉스는 그대로다. */
const BUILTIN_IDS = ['pickle', 'gemini', 'groq', 'openrouter', 'gpt', 'claude', 'perplexity', 'muse'];
const Y_AXIS = new THREE.Vector3(0, 1, 0);

/* 책상 배치 슬롯 — 와이드(가로) / 컴팩트(세로·모바일) */
const DESK_SLOTS_WIDE = [
  { x: -9.2, z: 1.5 },
  { x: -6.57, z: 0.95 },
  { x: -3.94, z: 0.58 },
  { x: -1.31, z: 0.36 },
  { x: 1.31, z: 0.36 },
  { x: 3.94, z: 0.58 },
  { x: 6.57, z: 0.95 },
  { x: 9.2, z: 1.5 },
];
const CUSTOM_SLOTS_WIDE = [
  { x: -7.4, z: -2.45 },
  { x: -4.48, z: -2.45 },
  { x: -1.5, z: -2.45 },
  { x: 1.5, z: -2.45 },
  { x: 4.48, z: -2.45 },
  { x: 7.4, z: -2.45 },
];
const DESK_SLOTS_COMPACT = [
  { x: -2.0, z: 3.3 },
  { x: 2.0, z: 3.3 },
  { x: -3.0, z: 0.15 },
  { x: 0, z: 0.15 },
  { x: 3.0, z: 0.15 },
  { x: -3.2, z: -3.0 },
  { x: 0, z: -3.0 },
  { x: 3.2, z: -3.0 },
];
const CUSTOM_SLOTS_COMPACT = [
  { x: -3.25, z: -5.0 },
  { x: 0, z: -5.0 },
  { x: 3.25, z: -5.0 },
  { x: -3.25, z: -6.6 },
  { x: 0, z: -6.6 },
  { x: 3.25, z: -6.6 },
];

const ROOM = { halfW: 11, backZ: -6.8, frontZ: 6.8, floorFront: 12, glassH: 3.5 };

/* --------------------------------------------------------------------------
   DOM
   -------------------------------------------------------------------------- */
const stage = document.getElementById('scene-stage');
const canvas = document.getElementById('scene-canvas');
const labelsRoot = document.getElementById('sceneLabels');
const cameraBar = document.getElementById('cameraBar');
const fallbackEl = document.getElementById('sceneFallback');

/* --------------------------------------------------------------------------
   런타임 상태
   -------------------------------------------------------------------------- */
let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let reflector = null;
let clockStart = 0;
let time = 0;
let lastFrame = 0;
let heroVisible = true;
let isCompact = false;
let currentView = 'overview';
let selectedId = null;
let roster = [];
let tableGroup = null;
let tableHolo = null;
let tween = null;

const desks = new Map(); // memberId -> desk entry
const hitMeshes = [];
const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
const _v = new THREE.Vector3();

let viewportW = 1;
let viewportH = 1;

let glowTex = null;
let marbleTex = null;
let floorTex = null;
let winMats = [];

let reduceMotionQuery = null;
let costarLights = []; // 장식 조명 애니메이션용

/* --------------------------------------------------------------------------
   서울 시간대 조명 (자동 · 낮 · 노을 · 야경)
   - 하늘·안개·별·도시 창문·환경광·노출을 하나의 팔레트로 묶어 부드럽게 전환한다
   -------------------------------------------------------------------------- */
const SEOUL_TZ = 'Asia/Seoul';
const TIME_MODES = ['auto', 'day', 'sunset', 'night'];
const TIME_MODE_KEY = 'pickleOffice.timeMode';
const TIME_MODE_LABEL = { auto: '자동(서울)', day: '낮', sunset: '노을', night: '야경' };

const TIME_PALETTES = {
  day: {
    skyTop: 0x3f93d6,
    skyHorizon: 0x9fcfee,
    skyBottom: 0x8fb6cc,
    glow: 0xfff8e2,
    glowStrength: 0.45,
    haze: 0xaed6ee,
    stars: 0,
    fog: 0xb4d6ec,
    fogNear: 22,
    fogFar: 200,
    hemiSky: 0xe7f4ff,
    hemiGround: 0x6b7a6c,
    hemiIntensity: 1.85,
    sun: 0xfff8e6,
    sunIntensity: 2.4,
    warm: 0xffe4bd,
    warmIntensity: 0.35,
    exposure: 1.05,
    windowTint: 0xffffff,
    cityRoof: 0x8fa6b6,
    ambientHalo: 0.35,
    forestFog: 0xcfe3d8,
    forestFogNear: 20,
    forestFogFar: 152,
    ridgeFar: 0xa6bfb0,
    ridgeMid: 0x5d8a70,
    treeDark: 0x1f4e36,
    forestGround: 0x2c5a41,
    mist: 0xe9f3ec,
    mistOpacity: 0.34,
    firefly: 0,
  },
  sunset: {
    skyTop: 0x2b2240,
    skyHorizon: 0x8a5665,
    skyBottom: 0x141926,
    glow: 0xff9f7a,
    glowStrength: 0.34,
    haze: 0x7a5563,
    stars: 0.18,
    fog: 0x3a2c4c,
    fogNear: 24,
    fogFar: 120,
    hemiSky: 0x9a8fc7,
    hemiGround: 0x0a1a17,
    hemiIntensity: 0.98,
    sun: 0xc3b8ff,
    sunIntensity: 1.25,
    warm: 0xffc48a,
    warmIntensity: 0.46,
    exposure: 1.06,
    windowTint: 0xffd6b8,
    cityRoof: 0x0d1522,
    ambientHalo: 0.92,
    forestFog: 0x4a3a4e,
    forestFogNear: 18,
    forestFogFar: 120,
    ridgeFar: 0x815d76,
    ridgeMid: 0x47344a,
    treeDark: 0x22312a,
    forestGround: 0x20342b,
    mist: 0xd9a494,
    mistOpacity: 0.28,
    firefly: 0.35,
  },
  night: {
    skyTop: 0x050a18,
    skyHorizon: 0x112039,
    skyBottom: 0x03060e,
    glow: 0x86a8ff,
    glowStrength: 0.16,
    haze: 0x14213a,
    stars: 0.92,
    fog: 0x0a1224,
    fogNear: 20,
    fogFar: 104,
    hemiSky: 0x8fa2d8,
    hemiGround: 0x0d2020,
    hemiIntensity: 1.3,
    sun: 0xbfd0ff,
    sunIntensity: 1.15,
    warm: 0xffc48f,
    warmIntensity: 0.72,
    exposure: 1.22,
    windowTint: 0xffffff,
    cityRoof: 0x080e18,
    ambientHalo: 1.18,
    forestFog: 0x0a1422,
    forestFogNear: 16,
    forestFogFar: 104,
    ridgeFar: 0x16253c,
    ridgeMid: 0x0b1726,
    treeDark: 0x06110f,
    forestGround: 0x08150f,
    mist: 0x2f5668,
    mistOpacity: 0.3,
    firefly: 0.9,
  },
};

let skyMat = null;
let starsMat = null;
let starsObj = null;
let hemiLight = null;
let sunLight = null;
let warmFillLight = null;
const cityRoofMats = [];
const dayWinMats = [];
const cityMeshes = []; // { mesh, variant } — 낮에는 밝은 창문 텍스처로 바꿔 끼운다
const roofMeshes = [];
let nightRoofMat = null;
let dayRoofMat = null;

/* --------------------------------------------------------------------------
   창밖 배경 — 🌲 숲속뷰(기본) / 🌃 도시뷰(선택)
   -------------------------------------------------------------------------- */
const BACKDROP_KEY = 'pickleOffice.backdrop';
const BACKDROPS = ['forest', 'city'];
const backdrop = { mode: 'forest' };
let cityGroup = null;
let forestGroup = null;
const forestMats = {}; // ground · ridgeFar · ridgeMid · foliage · trunk
let mistGroup = null;
let mistMat = null;
let fireflyGroup = null;
let fireflyMat = null;
let fireflyBase = null; // {positions: Float32Array, phase: Float32Array, count}

const timePalette = {
  mode: 'auto',
  resolved: 'night',
  lastCheck: 0,
  clockLabel: '',
  dirty: false,
  current: null,
  target: null,
};

function makePaletteSlot(source) {
  return {
    skyTop: new THREE.Color(source.skyTop),
    skyHorizon: new THREE.Color(source.skyHorizon),
    skyBottom: new THREE.Color(source.skyBottom),
    glow: new THREE.Color(source.glow),
    glowStrength: source.glowStrength,
    haze: new THREE.Color(source.haze),
    stars: source.stars,
    fog: new THREE.Color(source.fog),
    fogNear: source.fogNear,
    fogFar: source.fogFar,
    hemiSky: new THREE.Color(source.hemiSky),
    hemiGround: new THREE.Color(source.hemiGround),
    hemiIntensity: source.hemiIntensity,
    sun: new THREE.Color(source.sun),
    sunIntensity: source.sunIntensity,
    warm: new THREE.Color(source.warm),
    warmIntensity: source.warmIntensity,
    exposure: source.exposure,
    windowTint: new THREE.Color(source.windowTint),
    cityRoof: new THREE.Color(source.cityRoof),
    ambientHalo: source.ambientHalo,
    ridgeFar: new THREE.Color(source.ridgeFar),
    ridgeMid: new THREE.Color(source.ridgeMid),
    treeDark: new THREE.Color(source.treeDark),
    forestGround: new THREE.Color(source.forestGround),
    mist: new THREE.Color(source.mist),
    mistOpacity: source.mistOpacity,
    firefly: source.firefly,
  };
}

const paletteColorKeys = ['skyTop', 'skyHorizon', 'skyBottom', 'glow', 'haze', 'fog', 'hemiSky', 'hemiGround', 'sun', 'warm', 'windowTint', 'cityRoof', 'ridgeFar', 'ridgeMid', 'treeDark', 'forestGround', 'mist'];
const paletteNumberKeys = ['glowStrength', 'stars', 'fogNear', 'fogFar', 'hemiIntensity', 'sunIntensity', 'warmIntensity', 'exposure', 'ambientHalo', 'mistOpacity', 'firefly'];

function seoulClockParts() {
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: SEOUL_TZ,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = fmt.formatToParts(new Date());
    let hour = 0;
    let minute = 0;
    for (const part of parts) {
      if (part.type === 'hour') hour = parseInt(part.value, 10) || 0;
      if (part.type === 'minute') minute = parseInt(part.value, 10) || 0;
    }
    if (hour === 24) hour = 0;
    return { hour, minute, minutes: hour * 60 + minute };
  } catch (err) {
    // Intl 시간대를 못 쓰는 브라우저는 UTC+9 로 계산한다
    const shifted = new Date(Date.now() + 9 * 3600 * 1000);
    const hour = shifted.getUTCHours();
    const minute = shifted.getUTCMinutes();
    return { hour, minute, minutes: hour * 60 + minute };
  }
}

function resolveTimeMode(mode, minutes) {
  if (mode === 'day' || mode === 'sunset' || mode === 'night') return mode;
  if (minutes >= 7 * 60 && minutes < 17 * 60) return 'day';
  if (minutes >= 17 * 60 && minutes < 19 * 60 + 30) return 'sunset';
  return 'night';
}

function applyTimePalette(palette) {
  if (!palette) return;
  if (skyMat && skyMat.uniforms) {
    skyMat.uniforms.topColor.value.copy(palette.skyTop);
    skyMat.uniforms.horizonColor.value.copy(palette.skyHorizon);
    skyMat.uniforms.bottomColor.value.copy(palette.skyBottom);
    skyMat.uniforms.glowColor.value.copy(palette.glow);
    skyMat.uniforms.hazeColor.value.copy(palette.haze);
    skyMat.uniforms.glowStrength.value = palette.glowStrength;
  }
  if (scene && scene.fog) {
    scene.fog.color.copy(palette.fog);
    scene.fog.near = palette.fogNear;
    scene.fog.far = palette.fogFar;
  }
  if (starsMat) {
    starsMat.opacity = palette.stars;
    if (starsObj) starsObj.visible = palette.stars > 0.02;
  }
  for (const mat of winMats) {
    if (mat && mat.color) mat.color.copy(palette.windowTint);
  }
  for (const mat of cityRoofMats) {
    if (mat && mat.color) mat.color.copy(palette.cityRoof);
  }
  if (hemiLight) {
    hemiLight.color.copy(palette.hemiSky);
    hemiLight.groundColor.copy(palette.hemiGround);
    hemiLight.intensity = palette.hemiIntensity;
  }
  if (sunLight) {
    sunLight.color.copy(palette.sun);
    sunLight.intensity = palette.sunIntensity;
  }
  if (warmFillLight) {
    warmFillLight.color.copy(palette.warm);
    warmFillLight.intensity = palette.warmIntensity;
  }
  if (renderer) renderer.toneMappingExposure = palette.exposure;
  /* 숲속뷰 머티리얼 색도 시간대에 맞춰 같이 바뀐다 */
  if (forestMats.ground && forestMats.ground.color) forestMats.ground.color.copy(palette.forestGround);
  if (forestMats.ridgeFar && forestMats.ridgeFar.color) forestMats.ridgeFar.color.copy(palette.ridgeFar);
  if (forestMats.ridgeMid && forestMats.ridgeMid.color) forestMats.ridgeMid.color.copy(palette.ridgeMid);
  if (forestMats.foliage && forestMats.foliage.color) forestMats.foliage.color.copy(palette.treeDark);
  if (mistMat) {
    mistMat.color.copy(palette.mist);
    mistMat.opacity = palette.mistOpacity;
  }
  if (fireflyMat) fireflyMat.opacity = palette.firefly;
  if (fireflyGroup) fireflyGroup.visible = palette.firefly > 0.02;
  for (const lamp of costarLights) {
    if (lamp.light) lamp.light.intensity = 16 * palette.ambientHalo;
    if (lamp.bulbMat) lamp.bulbMat.color.setRGB(1, 0.88, 0.69).multiplyScalar(Math.min(1.4, 0.75 + palette.ambientHalo * 0.35));
    lamp.baseOpacity = 0.75 * Math.min(1.25, palette.ambientHalo);
  }
  if (stage) stage.dataset.time = timePalette.resolved;
}

/* 낮에는 도시 창문·옥상 텍스처를 밝은 것으로 바꿔 끼운다 (밤 텍스처는 어두운 파사드 기준이라 낮에 그대로 쓰면 실루엣이 된다) */
function applyCityMode(resolvedKey) {
  if (!cityMeshes.length) return;
  const day = resolvedKey === 'day';
  for (const item of cityMeshes) {
    if (item.mesh && item.mesh.material) item.mesh.material = day ? dayWinMats[item.variant] : winMats[item.variant];
  }
  if (nightRoofMat && dayRoofMat) {
    for (const mesh of roofMeshes) mesh.material = day ? dayRoofMat : nightRoofMat;
  }
}

function setTimePaletteTarget(resolvedKey, options) {
  const opts = options || {};
  const base = TIME_PALETTES[resolvedKey] || TIME_PALETTES.night;
  /* 같은 팔레트라도 창밖 배경이 숲이면 안개를 숲 안개 색·거리로 바꿔 쓴다 */
  const source =
    backdrop.mode === 'forest'
      ? { ...base, fog: base.forestFog, fogNear: base.forestFogNear, fogFar: base.forestFogFar }
      : base;
  applyCityMode(resolvedKey);
  if (!timePalette.current) timePalette.current = makePaletteSlot(source);
  if (!timePalette.target) timePalette.target = makePaletteSlot(source);
  const target = timePalette.target;
  for (const key of paletteColorKeys) target[key].set(source[key]);
  for (const key of paletteNumberKeys) target[key] = source[key];
  if (opts.instant) {
    const current = timePalette.current;
    for (const key of paletteColorKeys) current[key].copy(target[key]);
    for (const key of paletteNumberKeys) current[key] = target[key];
  }
  timePalette.dirty = true;
  applyTimePalette(timePalette.current);
}

function stepTimePalette(dt) {
  if (!timePalette.dirty || !timePalette.current || !timePalette.target) return;
  const current = timePalette.current;
  const target = timePalette.target;
  const k = 1 - Math.exp(-Math.max(0.0001, dt) * 2.2);
  let settled = true;
  for (const key of paletteColorKeys) {
    current[key].lerp(target[key], k);
    if (settled) {
      const c = current[key];
      const d = target[key];
      if (Math.abs(c.r - d.r) + Math.abs(c.g - d.g) + Math.abs(c.b - d.b) > 0.004) settled = false;
    }
  }
  for (const key of paletteNumberKeys) {
    current[key] += (target[key] - current[key]) * k;
    if (settled && Math.abs(current[key] - target[key]) > 0.002) settled = false;
  }
  applyTimePalette(current);
  if (settled) {
    for (const key of paletteColorKeys) current[key].copy(target[key]);
    for (const key of paletteNumberKeys) current[key] = target[key];
    applyTimePalette(current);
    timePalette.dirty = false;
  }
}

function updateTimeModePills() {
  const group = document.getElementById('sceneTimeModes');
  if (!group) return;
  for (const btn of group.querySelectorAll('[data-time-mode]')) {
    const active = btn.dataset.timeMode === timePalette.mode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  const clock = document.getElementById('seoulClockLabel');
  if (clock && timePalette.clockLabel) clock.textContent = timePalette.clockLabel;
  if (stage) stage.dataset.timeMode = timePalette.mode;
}

function refreshSeoulClock(force) {
  const now = seoulClockParts();
  const label = `${String(now.hour).padStart(2, '0')}:${String(now.minute).padStart(2, '0')}`;
  const labelChanged = label !== timePalette.clockLabel;
  timePalette.clockLabel = label;
  if (timePalette.mode === 'auto') {
    const resolved = resolveTimeMode('auto', now.minutes);
    if (resolved !== timePalette.resolved || force) {
      timePalette.resolved = resolved;
      setTimePaletteTarget(resolved, { instant: Boolean(force) });
    }
  }
  if (labelChanged || force) updateTimeModePills();
}

function setTimeMode(mode, options) {
  const opts = options || {};
  const nextMode = TIME_MODES.indexOf(mode) >= 0 ? mode : 'auto';
  timePalette.mode = nextMode;
  const now = seoulClockParts();
  timePalette.clockLabel = `${String(now.hour).padStart(2, '0')}:${String(now.minute).padStart(2, '0')}`;
  const resolved = resolveTimeMode(nextMode, now.minutes);
  timePalette.resolved = resolved;
  setTimePaletteTarget(resolved, { instant: opts.instant === true });
  updateTimeModePills();
  if (opts.persist !== false) {
    try {
      window.localStorage.setItem(TIME_MODE_KEY, nextMode);
    } catch (err) {
      /* 사생활 보호 모드 등으로 저장이 막혀도 조명은 그대로 동작한다 */
    }
  }
}

function loadTimeModePreference() {
  try {
    const saved = window.localStorage.getItem(TIME_MODE_KEY);
    if (saved && TIME_MODES.indexOf(saved) >= 0) return saved;
  } catch (err) {
    /* ignore */
  }
  return 'auto';
}

function bindTimeModePills() {
  const group = document.getElementById('sceneTimeModes');
  if (!group) return;
  group.addEventListener('click', (event) => {
    const btn = event.target && event.target.closest ? event.target.closest('[data-time-mode]') : null;
    if (!btn) return;
    const mode = btn.dataset.timeMode;
    if (mode === timePalette.mode) return;
    setTimeMode(mode);
  });
}

/* 🌲 숲 / 🌃 도시 배경 전환 */
function updateBackdropPills() {
  const group = document.getElementById('sceneTimeModes');
  if (group) {
    for (const btn of group.querySelectorAll('[data-backdrop]')) {
      const active = btn.dataset.backdrop === backdrop.mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }
  if (stage) stage.dataset.backdrop = backdrop.mode;
}

function applyBackdrop(mode, options) {
  const opts = options || {};
  const next = BACKDROPS.indexOf(mode) >= 0 ? mode : 'forest';
  backdrop.mode = next;
  if (cityGroup) cityGroup.visible = next === 'city';
  if (forestGroup) forestGroup.visible = next === 'forest';
  updateBackdropPills();
  /* 안개 색·거리가 배경에 따라 달라지므로 같은 시간대 팔레트를 다시 맞춘다 */
  if (timePalette.resolved) setTimePaletteTarget(timePalette.resolved, { instant: opts.instant === true });
  if (opts.persist !== false) {
    try {
      window.localStorage.setItem(BACKDROP_KEY, next);
    } catch (err) {
      /* 저장이 막혀도 전환은 그대로 동작한다 */
    }
  }
}

function loadBackdropPreference() {
  try {
    const saved = window.localStorage.getItem(BACKDROP_KEY);
    if (saved && BACKDROPS.indexOf(saved) >= 0) return saved;
  } catch (err) {
    /* ignore */
  }
  return 'forest'; // 처음 열었을 때는 숲속뷰
}

function bindBackdropPills() {
  const group = document.getElementById('sceneTimeModes');
  if (!group) return;
  group.addEventListener('click', (event) => {
    const btn = event.target && event.target.closest ? event.target.closest('[data-backdrop]') : null;
    if (!btn) return;
    const mode = btn.dataset.backdrop;
    if (mode === backdrop.mode) return;
    applyBackdrop(mode);
  });
}

/* --------------------------------------------------------------------------
   작은 유틸
   -------------------------------------------------------------------------- */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function random() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function prefersReducedMotion() {
  return Boolean(reduceMotionQuery && reduceMotionQuery.matches);
}

function showFallback(message) {
  if (fallbackEl) {
    fallbackEl.textContent = message;
    fallbackEl.hidden = false;
  }
  if (stage) stage.classList.add('is-fallback');
}

function normalizeMember(raw) {
  const id = String(raw && raw.id ? raw.id : '').trim();
  const color = typeof (raw && raw.color) === 'string' && raw.color.trim() ? raw.color.trim() : FALLBACK_COLOR;
  return {
    id,
    name: String((raw && raw.name) || 'AI').slice(0, 24),
    emoji: String((raw && raw.emoji) || '🤖').slice(0, 4),
    role: String((raw && raw.role) || '').slice(0, 40),
    color,
    enabled: raw && raw.enabled !== false,
    status: raw && STATUS_LABEL[raw.status] ? raw.status : 'idle',
  };
}

/* --------------------------------------------------------------------------
   절차적 텍스처
   -------------------------------------------------------------------------- */
function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.22, 'rgba(255,255,255,0.72)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.26)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeMarbleTexture() {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d');
  const rnd = mulberry32(1337);
  const base = g.createLinearGradient(0, 0, 512, 256);
  base.addColorStop(0, '#efe8d8');
  base.addColorStop(0.55, '#e6ddc9');
  base.addColorStop(1, '#d9cfb8');
  g.fillStyle = base;
  g.fillRect(0, 0, 512, 256);
  for (let i = 0; i < 26; i += 1) {
    g.strokeStyle = `rgba(${110 + rnd() * 40},${100 + rnd() * 30},${82 + rnd() * 28},${0.05 + rnd() * 0.09})`;
    g.lineWidth = 0.6 + rnd() * 1.8;
    g.beginPath();
    let x = rnd() * 512;
    let y = rnd() * 256;
    g.moveTo(x, y);
    for (let k = 0; k < 4; k += 1) {
      x += (rnd() - 0.5) * 190;
      y += (rnd() - 0.5) * 80;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  for (let i = 0; i < 140; i += 1) {
    g.fillStyle = `rgba(200,170,105,${0.08 + rnd() * 0.14})`;
    g.fillRect(rnd() * 512, rnd() * 256, 1.2, 1.2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function makeFloorTexture() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d');
  const rnd = mulberry32(4242);
  // 딥 에메랄드 반투명 대리석 — 아래 Reflector 반사가 은은하게 비쳐 보이도록 alpha 를 남긴다
  const base = g.createLinearGradient(0, 0, 1024, 512);
  base.addColorStop(0, 'rgba(7, 34, 30, 0.70)');
  base.addColorStop(0.5, 'rgba(4, 24, 24, 0.62)');
  base.addColorStop(1, 'rgba(8, 30, 34, 0.70)');
  g.fillStyle = base;
  g.fillRect(0, 0, 1024, 512);
  // 대리석 결
  for (let i = 0; i < 46; i += 1) {
    g.strokeStyle = `rgba(${150 + rnd() * 50},${200 + rnd() * 40},${180 + rnd() * 40},${0.02 + rnd() * 0.04})`;
    g.lineWidth = 1 + rnd() * 2.4;
    g.beginPath();
    let x = rnd() * 1024;
    let y = rnd() * 512;
    g.moveTo(x, y);
    for (let k = 0; k < 3; k += 1) {
      x += (rnd() - 0.5) * 320;
      y += (rnd() - 0.5) * 120;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  // 대형 석재 타일 + 샴페인 골드 인레이 라인
  const cols = 4;
  const rows = 3;
  for (let i = 0; i <= cols; i += 1) {
    const x = (i / cols) * 1024;
    g.strokeStyle = 'rgba(200, 162, 83, 0.12)';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, 512);
    g.stroke();
    g.strokeStyle = 'rgba(0,0,0,0.22)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(x + 3, 0);
    g.lineTo(x + 3, 512);
    g.stroke();
  }
  for (let j = 0; j <= rows; j += 1) {
    const y = (j / rows) * 512;
    g.strokeStyle = 'rgba(200, 162, 83, 0.12)';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(1024, y);
    g.stroke();
    g.strokeStyle = 'rgba(0,0,0,0.22)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, y + 3);
    g.lineTo(1024, y + 3);
    g.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1.5, 1.5);
  tex.anisotropy = 4;
  return tex;
}

function makeWindowTexture(variant, daylight) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');
  const rnd = mulberry32((daylight ? 4400 : 9001) + variant * 131);
  const bases = daylight
    ? ['#8ba1b2', '#93a8b8', '#8299ab', '#9db0bf', '#7e94a6', '#8fa4b4', '#8aa0b1', '#98adbc']
    : ['#0a1019', '#0b1320', '#0c1422', '#0d1526', '#091019', '#0f1828', '#0a121d', '#0c1624'];
  g.fillStyle = bases[variant % bases.length];
  g.fillRect(0, 0, 256, 512);

  // 층별 미세한 명도 차
  const rows = 26;
  const cols = 12;
  const padX = 10;
  const padY = 12;
  const cw = (256 - padX * 2) / cols;
  const ch = (512 - padY * 2) / rows;
  for (let r = 0; r < rows; r += 1) {
    g.fillStyle = `rgba(255,255,255,${0.01 + rnd() * 0.016})`;
    g.fillRect(padX, padY + r * ch, 256 - padX * 2, ch * 0.9);
  }
  const litColors = daylight
    ? ['#eaf6ff', '#f7fcff', '#dcecf8', '#ffffff', '#e2f0fa', '#cfe4f2', '#f2f9ff', '#d8ebf7']
    : ['#ffe7ac', '#ffd27f', '#fff2d2', '#ffdf9a', '#c9dcff', '#a9c8ff', '#fff7e6', '#ffc56e', '#e8eeff', '#f5d9a1'];
  for (let r = 0; r < rows; r += 1) {
    const rowBias = rnd() < 0.12 ? 0.55 : rnd() < 0.24 ? 0.1 : 0.3;
    for (let col = 0; col < cols; col += 1) {
      const x = padX + col * cw;
      const y = padY + r * ch;
      const lit = rnd() < rowBias;
      if (lit) {
        g.globalAlpha = 0.38 + rnd() * 0.5;
        g.fillStyle = litColors[Math.floor(rnd() * litColors.length)];
        g.fillRect(x + 1.3, y + 1.6, cw - 2.6, ch - 3.4);
        g.globalAlpha = 1;
      } else {
        g.fillStyle = daylight ? 'rgba(58, 82, 104, 0.18)' : 'rgba(120,150,200,0.06)';
        g.fillRect(x + 1.3, y + 1.6, cw - 2.6, ch - 3.4);
      }
    }
  }
  // 외곽 어두운 프레임
  g.strokeStyle = 'rgba(0,0,0,0.35)';
  g.lineWidth = 3;
  g.strokeRect(0, 0, 256, 512);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = 4;
  return tex;
}

/* --------------------------------------------------------------------------
   환경: 하늘 · 별 · 도시 · 룸 · 유리 · 가구
   -------------------------------------------------------------------------- */
function buildWorld() {
  glowTex = makeGlowTexture();
  marbleTex = makeMarbleTexture();
  floorTex = makeFloorTexture();

  scene.fog = new THREE.Fog(0x3a2c4c, 22, 112);

  buildSky();
  buildStars();
  buildCity();
  buildForest();
  buildRoom();
  buildTable();
  buildPlants();
  buildAmbientLights();
}

function buildSky() {
  const geo = new THREE.SphereGeometry(230, 32, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color('#2b2240') },
      horizonColor: { value: new THREE.Color('#6b4a5e') },
      bottomColor: { value: new THREE.Color('#141926') },
      glowColor: { value: new THREE.Color('#ff9f7a') },
      hazeColor: { value: new THREE.Color('#7a5563') },
      glowStrength: { value: 0.28 },
      glowDir: { value: new THREE.Vector3(0.04, 0.05, -1).normalize() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 bottomColor;
      uniform vec3 glowColor;
      uniform vec3 hazeColor;
      uniform float glowStrength;
      uniform vec3 glowDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(horizonColor, topColor, smoothstep(0.0, 0.62, h));
        col = mix(bottomColor, col, smoothstep(-0.35, 0.0, h));
        float glow = pow(max(dot(d, glowDir), 0.0), 7.0);
        col += glowColor * glow * glowStrength;
        float haze = pow(1.0 - clamp(abs(h), 0.0, 1.0), 9.0);
        col += hazeColor * haze * 0.5;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);
  skyMat = mat;
}

function buildStars() {
  const count = 760;
  const rnd = mulberry32(24680);
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    const theta = rnd() * Math.PI * 2;
    const phi = Math.acos(0.12 + rnd() * 0.88); // 위쪽 하늘
    const r = 205;
    positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = r * Math.cos(phi);
    positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.PointsMaterial({
    color: 0xe6ecff,
    size: 1.75,
    sizeAttenuation: false,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const stars = new THREE.Points(geo, mat);
  stars.renderOrder = -5;
  scene.add(stars);
  starsMat = mat;
  starsObj = stars;
}

function buildCity() {
  winMats = [];
  dayWinMats.length = 0;
  cityMeshes.length = 0;
  roofMeshes.length = 0;
  for (let v = 0; v < 8; v += 1) {
    winMats.push(new THREE.MeshBasicMaterial({ map: makeWindowTexture(v), fog: true }));
    dayWinMats.push(new THREE.MeshBasicMaterial({ map: makeWindowTexture(v, true), fog: true }));
  }
  const roofMat = new THREE.MeshBasicMaterial({ color: 0x0d1522, fog: true });
  nightRoofMat = roofMat;
  dayRoofMat = new THREE.MeshBasicMaterial({ color: 0x7e93a3, fog: true });
  cityRoofMats.length = 0;
  cityRoofMats.push(roofMat);
  const accents = [
    new THREE.MeshBasicMaterial({ color: 0xb86e4c, fog: true }),
    new THREE.MeshBasicMaterial({ color: 0xa9814a, fog: true }),
    new THREE.MeshBasicMaterial({ color: 0x9e4b3e, fog: true }),
    new THREE.MeshBasicMaterial({ color: 0x6f9c92, fog: true }),
  ];
  const rnd = mulberry32(20261216);
  const city = new THREE.Group();
  city.name = 'city';

  const stride = 6.9;
  for (let gx = -78; gx <= 78; gx += stride) {
    for (let gz = -80; gz <= 36; gz += stride) {
      const x = gx + (rnd() - 0.5) * 3.4;
      const z = gz + (rnd() - 0.5) * 3.4;
      const radius = Math.hypot(x, z - 3);
      if (radius > 80) continue;
      // 앞쪽·옆쪽 카메라 궤도 공간 확보
      if (z > -10.4 && Math.hypot(x, z - 3) < 30) continue;
      if (rnd() < 0.12) continue;

      const dist = Math.max(10, Math.hypot(x, z));
      const w = 2.6 + rnd() * 3.8;
      const d = 2.6 + rnd() * 3.8;
      let topY = -0.5 + dist * 0.075 + rnd() * (3.5 + dist * 0.09);
      if (rnd() < 0.06 && dist > 34) topY += 4 + rnd() * 5; // 간간이 솟은 랜드마크
      const baseY = -85;
      const h = topY - baseY;

      const geo = new THREE.BoxGeometry(w, h, d);
      const uv = geo.attributes.uv;
      const uRep = Math.max(1, Math.round(Math.max(w, d) / 4.4));
      const vRep = Math.max(1, Math.round(h / 40));
      for (let i = 0; i < uv.count; i += 1) {
        uv.setXY(i, uv.getX(i) * uRep, uv.getY(i) * vRep);
      }
      uv.needsUpdate = true;

      const variant = Math.floor(rnd() * winMats.length);
      const mesh = new THREE.Mesh(geo, winMats[variant]);
      mesh.position.set(x, baseY + h / 2, z);
      city.add(mesh);
      cityMeshes.push({ mesh, variant });

      // 루프 슬래브
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.4, d + 0.3), roofMat);
      roof.position.set(x, topY + 0.14, z);
      city.add(roof);
      roofMeshes.push(roof);

      // 옥상 기계실
      if (rnd() < 0.36) {
        const mech = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.4, 0.6 + rnd() * 1.2, d * 0.4),
          roofMat,
        );
        mech.position.set(x + (rnd() - 0.5) * w * 0.2, topY + 0.8, z + (rnd() - 0.5) * d * 0.2);
        city.add(mech);
        roofMeshes.push(mech);
      }
      // 골드/웜 액센트 루프 림
      if (rnd() < 0.22) {
        const rim = new THREE.Mesh(
          new THREE.BoxGeometry(w + 0.36, 0.07, d + 0.36),
          accents[Math.floor(rnd() * accents.length)],
        );
        rim.position.set(x, topY + 0.36, z);
        city.add(rim);
      }
      // 가끔 황금빛 꼭대기 라인
      if (rnd() < 0.08) {
        const cap = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.7, 0.08, d * 0.7),
          new THREE.MeshBasicMaterial({ color: 0xc9a56b, fog: true }),
        );
        cap.position.set(x, topY + 1.45, z);
        city.add(cap);
      }
    }
  }
  scene.add(city);
  cityGroup = city;
}

/* --------------------------------------------------------------------------
   🌲 숲속뷰 — 겹겹이 이는 능선 · 입체 소나무 숲 · 숲 안개 · 반딧불이
   - 도시뷰와 같은 시간대(낮/노을/야경) 팔레트를 그대로 따라간다
   - 기본 배경이고, 🌃 도시를 고르면 도시 그룹만 보인다
   -------------------------------------------------------------------------- */
function buildForest() {
  const forest = new THREE.Group();
  forest.name = 'forest';
  const rnd = mulberry32(20261217);

  /* 바닥 — 부드러운 숲 바닥 (방 슬래브 아래로 깔린다) */
  const groundMat = new THREE.MeshLambertMaterial({ color: 0x2c5a41 });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(232, 56), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, -0.72, -8);
  ground.receiveShadow = false;
  forest.add(ground);
  forestMats.ground = groundMat;

  /* 능선 — 멀수록 밝고 흐린 색의 큰 언덕, 가까울수록 짙은 언덕 */
  const hillGeo = new THREE.ConeGeometry(1, 1, 9, 1);
  const farMat = new THREE.MeshBasicMaterial({ color: 0xa6bfb0, fog: true });
  const midMat = new THREE.MeshLambertMaterial({ color: 0x5d8a70, fog: true });
  forestMats.ridgeFar = farMat;
  forestMats.ridgeMid = midMat;

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  const placeHills = (mat, count, minR, maxR, minH, maxH, minBase, maxBase) => {
    const mesh = new THREE.InstancedMesh(hillGeo, mat, count);
    mesh.frustumCulled = false;
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count) * Math.PI * 2 + (rnd() - 0.5) * 0.22;
      const radius = minR + rnd() * (maxR - minR);
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius - 6;
      const h = minH + rnd() * (maxH - minH);
      const base = minBase + rnd() * (maxBase - minBase);
      dummy.position.set(x, h / 2 - 0.7, z);
      dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
      dummy.scale.set(base, h, base * (0.55 + rnd() * 0.35));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      const v = 0.86 + rnd() * 0.2;
      color.setRGB(v, v, v);
      mesh.setColorAt(i, color);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    forest.add(mesh);
  };
  placeHills(farMat, 30, 104, 165, 10, 26, 52, 92);
  placeHills(midMat, 26, 58, 100, 6, 16, 28, 50);

  /* 입체 소나무 — 원뿔 3단 + 기둥, 인스턴스로 한 번에 그린다 */
  const treeCount = isCompact ? 300 : 520;
  const foliageMat = new THREE.MeshLambertMaterial({ color: 0x1f4e36, fog: true });
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x2c2118, fog: true });
  forestMats.foliage = foliageMat;
  forestMats.trunk = trunkMat;

  const tierGeo = [
    new THREE.ConeGeometry(1, 1, 7, 1),
    new THREE.ConeGeometry(1, 1, 7, 1),
    new THREE.ConeGeometry(1, 1, 7, 1),
  ];
  const tiers = tierGeo.map((geo) => {
    const mesh = new THREE.InstancedMesh(geo, foliageMat, treeCount);
    mesh.frustumCulled = false;
    forest.add(mesh);
    return mesh;
  });
  const trunks = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.55, 0.75, 1, 5), trunkMat, treeCount);
  trunks.frustumCulled = false;
  forest.add(trunks);

  let placed = 0;
  let guard = 0;
  while (placed < treeCount && guard < treeCount * 6) {
    guard += 1;
    const angle = rnd() * Math.PI * 2;
    const radius = 16 + Math.pow(rnd(), 0.68) * 78;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius - 4;
    // 방·테라스·카메라 앞마당은 비워 둔다
    if (Math.abs(x) < 12.6 && z > -8.4 && z < 13.4) continue;
    if (z > -10 && Math.hypot(x, z - 3) < 23) continue;

    const h = (4.2 + rnd() * 7.4) * (radius < 34 ? 1.08 : 1);
    const lean = (rnd() - 0.5) * 0.05;
    const spin = rnd() * Math.PI * 2;
    const trunkH = h * 0.42;
    dummy.position.set(x, trunkH / 2 - 0.6, z);
    dummy.rotation.set(0, spin, 0);
    dummy.scale.set(h * 0.022, trunkH, h * 0.022);
    dummy.updateMatrix();
    trunks.setMatrixAt(placed, dummy.matrix);

    const tierSpecs = [
      { y: h * 0.3, r: h * 0.29, th: h * 0.46 },
      { y: h * 0.53, r: h * 0.225, th: h * 0.4 },
      { y: h * 0.74, r: h * 0.15, th: h * 0.36 },
    ];
    tierSpecs.forEach((spec, index) => {
      dummy.position.set(x, spec.y - 0.6, z);
      dummy.rotation.set(lean, spin, 0);
      dummy.scale.set(spec.r, spec.th, spec.r);
      dummy.updateMatrix();
      tiers[index].setMatrixAt(placed, dummy.matrix);
    });

    const v = 0.78 + rnd() * 0.36;
    color.setRGB(v, v * (0.96 + rnd() * 0.08), v);
    for (const mesh of tiers) mesh.setColorAt(placed, color);
    placed += 1;
  }
  // 남는 인스턴스는 보이지 않게 0 스케일
  dummy.position.set(0, -50, 0);
  dummy.scale.set(0, 0, 0);
  dummy.updateMatrix();
  for (let i = placed; i < treeCount; i += 1) {
    trunks.setMatrixAt(i, dummy.matrix);
    for (const mesh of tiers) mesh.setMatrixAt(i, dummy.matrix);
  }
  trunks.instanceMatrix.needsUpdate = true;
  for (const mesh of tiers) {
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  /* 숲 안개 — 카메라를 향하는 부드러운 띠 */
  mistMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0xe9f3ec,
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  mistGroup = new THREE.Group();
  mistGroup.name = 'forest-mist';
  for (let i = 0; i < 13; i += 1) {
    const angle = rnd() * Math.PI * 2;
    const radius = 24 + rnd() * 54;
    const sprite = new THREE.Sprite(mistMat);
    sprite.position.set(Math.cos(angle) * radius, 1.1 + rnd() * 3.4, Math.sin(angle) * radius - 6);
    const w = 26 + rnd() * 30;
    sprite.scale.set(w, w * (0.22 + rnd() * 0.18), 1);
    sprite.renderOrder = 2;
    mistGroup.add(sprite);
  }
  forest.add(mistGroup);

  /* 반딧불이 — 야경·노을에만 은은하게 */
  const flyCount = isCompact ? 110 : 170;
  const positions = new Float32Array(flyCount * 3);
  const phases = new Float32Array(flyCount);
  let flyPlaced = 0;
  let flyGuard = 0;
  while (flyPlaced < flyCount && flyGuard < flyCount * 8) {
    flyGuard += 1;
    const angle = rnd() * Math.PI * 2;
    const radius = 15 + Math.pow(rnd(), 0.8) * 42;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius - 4;
    if (Math.abs(x) < 12 && z > -8 && z < 13) continue;
    positions[flyPlaced * 3] = x;
    positions[flyPlaced * 3 + 1] = 1.2 + rnd() * 5.8;
    positions[flyPlaced * 3 + 2] = z;
    phases[flyPlaced] = rnd() * Math.PI * 2;
    flyPlaced += 1;
  }
  const flyGeo = new THREE.BufferGeometry();
  for (let i = flyPlaced; i < flyCount; i += 1) {
    positions[i * 3 + 1] = -260; // 사용하지 않는 포인트는 화면 밖으로
  }
  flyGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  fireflyMat = new THREE.PointsMaterial({
    map: glowTex,
    color: 0xd9ffb4,
    size: 1.4,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
    fog: false,
    toneMapped: false,
  });
  fireflyGroup = new THREE.Points(flyGeo, fireflyMat);
  fireflyGroup.name = 'forest-fireflies';
  fireflyGroup.visible = false;
  forest.add(fireflyGroup);
  fireflyBase = { positions, phase: phases, count: flyPlaced };

  forest.visible = backdrop.mode === 'forest';
  scene.add(forest);
  forestGroup = forest;
}

function buildRoom() {
  const { halfW, backZ, frontZ, floorFront } = ROOM;
  const floorDepth = floorFront - backZ;
  const floorMidZ = (backZ + floorFront) / 2;
  const depth = frontZ - backZ;
  const midZ = (backZ + frontZ) / 2;

  // 바닥 슬래브 (카메라 쪽으로 앞마당까지 넓게) — 아래로 도시가 비치지 않도록
  const slab = new THREE.Mesh(
    new THREE.BoxGeometry(halfW * 2 + 0.6, 0.4, floorDepth + 0.6),
    new THREE.MeshStandardMaterial({ color: 0x071d1a, roughness: 0.65, metalness: 0.35 }),
  );
  slab.position.set(0, -0.21, floorMidZ);
  scene.add(slab);

  // 반사 바닥 (데스크톱) 또는 광택 바닥 (모바일)
  if (!isCompact) {
    try {
      reflector = new Reflector(new THREE.PlaneGeometry(halfW * 2, floorDepth), {
        clipBias: 0.003,
        textureWidth: 1024,
        textureHeight: 512,
        color: 0x4b5f5c,
        multisample: 2,
      });
      reflector.rotation.x = -Math.PI / 2;
      reflector.position.set(0, 0.002, floorMidZ);
      scene.add(reflector);
    } catch (err) {
      reflector = null;
    }
  }
  if (!reflector) {
    const gloss = new THREE.Mesh(
      new THREE.PlaneGeometry(halfW * 2, floorDepth),
      new THREE.MeshStandardMaterial({ color: 0x0a2723, roughness: 0.16, metalness: 0.55 }),
    );
    gloss.rotation.x = -Math.PI / 2;
    gloss.position.set(0, 0.002, floorMidZ);
    scene.add(gloss);
  }

  // 대리석 타일 오버레이 (반사를 은은하게 눌러주고 골드 인레이를 얹는다)
  const overlay = new THREE.Mesh(
    new THREE.PlaneGeometry(halfW * 2, floorDepth),
    new THREE.MeshBasicMaterial({
      map: floorTex,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  overlay.rotation.x = -Math.PI / 2;
  overlay.position.set(0, 0.012, floorMidZ);
  overlay.renderOrder = 1;
  scene.add(overlay);

  // 골드 바닥 테두리
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xc8a253,
    metalness: 0.95,
    roughness: 0.25,
    emissive: 0x3a2a10,
    emissiveIntensity: 0.5,
  });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x131c22, metalness: 0.85, roughness: 0.32 });
  const trimH = 0.05;
  const backTrim = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.1, trimH, 0.1), goldMat);
  backTrim.position.set(0, 0.03, backZ);
  scene.add(backTrim);
  for (const side of [-1, 1]) {
    const sideTrim = new THREE.Mesh(new THREE.BoxGeometry(0.1, trimH, floorDepth + 0.1), goldMat);
    sideTrim.position.set(side * halfW, 0.03, floorMidZ);
    scene.add(sideTrim);
  }
  const frontTrim = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.1, trimH, 0.1), goldMat);
  frontTrim.position.set(0, 0.028, frontZ);
  scene.add(frontTrim);
  const apronTrim = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.1, trimH, 0.1), goldMat);
  apronTrim.position.set(0, 0.026, floorFront - 0.05);
  scene.add(apronTrim);

  // 유리 커튼월 (뒤 + 좌우)
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0xa9d3e8,
    transparent: true,
    opacity: 0.065,
    roughness: 0.05,
    metalness: 0,
    side: THREE.DoubleSide,
    depthWrite: false,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
  });
  const glassH = ROOM.glassH;

  const backGlass = new THREE.Mesh(new THREE.PlaneGeometry(halfW * 2, glassH), glassMat);
  backGlass.position.set(0, glassH / 2, backZ);
  backGlass.renderOrder = 4;
  scene.add(backGlass);
  for (const side of [-1, 1]) {
    const sideGlass = new THREE.Mesh(new THREE.PlaneGeometry(depth, glassH), glassMat);
    sideGlass.rotation.y = Math.PI / 2;
    sideGlass.position.set(side * halfW, glassH / 2, midZ);
    sideGlass.renderOrder = 4;
    scene.add(sideGlass);
  }

  // 창틀(멀리언) — 뒤
  const mullionGeoBack = new THREE.BoxGeometry(0.085, glassH, 0.085);
  const mullionXs = [-11, -8.25, -5.5, -2.75, 0, 2.75, 5.5, 8.25, 11];
  for (const x of mullionXs) {
    const bar = new THREE.Mesh(mullionGeoBack, darkMetal);
    bar.position.set(x, glassH / 2, backZ);
    scene.add(bar);
  }
  // 창틀 — 좌우
  const mullionGeoZ = new THREE.BoxGeometry(0.085, glassH, 0.085);
  const mullionZs = [-6.8, -4.1, -1.35, 1.35, 4.1, 6.8];
  for (const side of [-1, 1]) {
    for (const z of mullionZs) {
      const bar = new THREE.Mesh(mullionGeoZ, darkMetal);
      bar.position.set(side * halfW, glassH / 2, z);
      scene.add(bar);
    }
  }
  // 상단 골드 레일
  const topRailMat = new THREE.MeshStandardMaterial({
    color: 0x9a7b38,
    metalness: 0.9,
    roughness: 0.3,
    emissive: 0x3a2a10,
    emissiveIntensity: 0.55,
  });
  const topBack = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.2, 0.13, 0.16), topRailMat);
  topBack.position.set(0, glassH + 0.02, backZ);
  scene.add(topBack);
  for (const side of [-1, 1]) {
    const topSide = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, depth + 0.2), topRailMat);
    topSide.position.set(side * halfW, glassH + 0.02, midZ);
    scene.add(topSide);
    // 모서리 기둥
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.24, glassH + 0.1, 0.24), darkMetal);
    col.position.set(side * halfW, glassH / 2, backZ);
    scene.add(col);
    const colCap = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.3), topRailMat);
    colCap.position.set(side * halfW, glassH + 0.08, backZ);
    scene.add(colCap);
  }
  // 하단 실 (창대)
  const sillMat = darkMetal;
  const sillBack = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.2, 0.1, 0.16), sillMat);
  sillBack.position.set(0, 0.06, backZ);
  scene.add(sillBack);
  for (const side of [-1, 1]) {
    const sillSide = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, depth + 0.2), sillMat);
    sillSide.position.set(side * halfW, 0.06, midZ);
    scene.add(sillSide);
  }

  // 웜 글로우 코너 스탠드 조명 (부티크 포인트)
  const lampPositions = [
    { x: -10.05, z: -4.2 },
    { x: 10.05, z: -4.2 },
  ];
  for (const lp of lampPositions) {
    const lamp = new THREE.Group();
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(0.025, 0.04, 2.35, 12),
      goldMat,
    );
    pole.position.y = 1.175;
    lamp.add(pole);
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 0.05, 20), darkMetal);
    base.position.y = 0.025;
    lamp.add(base);
    const bulb = new THREE.Mesh(
      new THREE.SphereGeometry(0.13, 20, 16),
      new THREE.MeshBasicMaterial({ color: 0xffe0b0, toneMapped: false }),
    );
    bulb.position.y = 2.44;
    lamp.add(bulb);
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: 0xffb877,
        blending: THREE.AdditiveBlending,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    halo.position.y = 2.44;
    halo.scale.set(2.4, 2.4, 1);
    lamp.add(halo);
    const light = new THREE.PointLight(0xffb877, 16, 7.5, 2);
    light.position.set(0, 2.4, 0);
    lamp.add(light);
    lamp.position.set(lp.x, 0, lp.z);
    scene.add(lamp);
    costarLights.push({ halo, baseOpacity: 0.75, phase: lp.x * 0.3, light, bulbMat: bulb.material });
  }
}

function makeChair(leatherColor = 0x17302c, frameColor = 0x1a2228) {
  const group = new THREE.Group();
  const leather = new THREE.MeshStandardMaterial({ color: leatherColor, roughness: 0.62, metalness: 0.08 });
  const frame = new THREE.MeshStandardMaterial({ color: frameColor, metalness: 0.85, roughness: 0.32 });

  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.09, 0.58), leather);
  seat.position.set(0, 0.5, 0);
  group.add(seat);

  const back = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.58, 0.075), leather);
  back.position.set(0, 0.86, 0.27);
  back.rotation.x = -0.08;
  group.add(back);

  const backTrim = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.05, 0.085), frame);
  backTrim.position.set(0, 1.13, 0.29);
  group.add(backTrim);

  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, 0.34, 12), frame);
  stem.position.y = 0.3;
  group.add(stem);

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.34, 0.04, 24), frame);
  base.position.y = 0.06;
  group.add(base);

  for (let i = 0; i < 4; i += 1) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 0.42), frame);
    const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
    arm.position.set(Math.cos(angle) * 0.2, 0.045, Math.sin(angle) * 0.2);
    arm.rotation.y = -angle;
    group.add(arm);
  }
  return group;
}

function buildTable() {
  tableGroup = new THREE.Group();
  tableGroup.name = 'conference-table';

  const topMat = new THREE.MeshStandardMaterial({ color: 0x0e1c1f, roughness: 0.16, metalness: 0.55 });
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xc8a253,
    metalness: 0.95,
    roughness: 0.24,
    emissive: 0x3a2a10,
    emissiveIntensity: 0.55,
  });
  const legMat = new THREE.MeshStandardMaterial({ color: 0x0b2b24, roughness: 0.45, metalness: 0.3 });

  const top = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.12, 1.8), topMat);
  top.position.y = 0.96;
  tableGroup.add(top);
  const trim = new THREE.Mesh(new THREE.BoxGeometry(6.3, 0.045, 1.9), goldMat);
  trim.position.y = 0.89;
  tableGroup.add(trim);
  for (const sx of [-2.25, 2.25]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.86, 1.15), legMat);
    leg.position.set(sx, 0.43, 0);
    tableGroup.add(leg);
    const legTrim = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.05, 1.2), goldMat);
    legTrim.position.set(sx, 0.05, 0);
    tableGroup.add(legTrim);
  }

  // 의자 6개 (뒤 3, 앞 3)
  for (const cx of [-1.9, 0, 1.9]) {
    const backChair = makeChair(0x14292a);
    backChair.position.set(cx, 0, -1.35);
    backChair.rotation.y = Math.PI;
    tableGroup.add(backChair);
    const frontChair = makeChair(0x14292a);
    frontChair.position.set(cx, 0, 1.35);
    tableGroup.add(frontChair);
  }

  // 중앙 황금 홀로그램 프로젝터
  tableHolo = new THREE.Group();
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.3, 0.08, 28), goldMat);
  base.position.y = 1.05;
  tableHolo.add(base);
  const ring = new THREE.Mesh(
    new THREE.TorusGeometry(0.34, 0.015, 10, 56),
    new THREE.MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 1.12;
  tableHolo.add(ring);
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(0.14, 0.28, 1.15, 28, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 0.13, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }),
  );
  beam.position.y = 1.65;
  tableHolo.add(beam);
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.16, 1),
    new THREE.MeshBasicMaterial({ color: 0xffe1a6, toneMapped: false }),
  );
  core.position.y = 2.14;
  tableHolo.add(core);
  const wire = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.27, 1),
    new THREE.MeshBasicMaterial({ color: 0xe8c27a, wireframe: true, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }),
  );
  wire.position.y = 2.14;
  tableHolo.add(wire);
  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: glowTex, color: 0xffc978, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.8, depthWrite: false, toneMapped: false }),
  );
  halo.position.y = 2.14;
  halo.scale.set(1.9, 1.9, 1);
  tableHolo.add(halo);
  tableHolo.userData = { core, wire, halo, ring };
  tableGroup.add(tableHolo);

  tableGroup.position.set(0, 0, -5.15);
  scene.add(tableGroup);
}

function makePlant(scale = 1) {
  const g = new THREE.Group();
  const potMat = new THREE.MeshStandardMaterial({ color: 0x0f2a25, roughness: 0.4, metalness: 0.3 });
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xb99652, metalness: 0.9, roughness: 0.3 });
  const leafMats = [
    new THREE.MeshStandardMaterial({ color: 0x1a5642, roughness: 0.8 }),
    new THREE.MeshStandardMaterial({ color: 0x22705a, roughness: 0.8 }),
    new THREE.MeshStandardMaterial({ color: 0x144636, roughness: 0.8 }),
  ];
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.26, 0.54, 22), potMat);
  pot.position.y = 0.27;
  g.add(pot);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.36, 0.025, 8, 28), goldMat);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.54;
  g.add(rim);
  const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.7, 10), new THREE.MeshStandardMaterial({ color: 0x2b241c, roughness: 0.9 }));
  trunk.position.y = 0.88;
  g.add(trunk);
  const rnd = mulberry32(31337 + Math.floor(scale * 100));
  const blobs = [
    { x: 0, y: 1.55, z: 0, r: 0.62 },
    { x: 0.34, y: 1.3, z: 0.12, r: 0.42 },
    { x: -0.3, y: 1.26, z: -0.14, r: 0.46 },
    { x: 0.05, y: 1.92, z: -0.05, r: 0.4 },
    { x: -0.16, y: 1.52, z: 0.3, r: 0.36 },
  ];
  for (let i = 0; i < blobs.length; i += 1) {
    const b = blobs[i];
    const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(b.r, 1), leafMats[Math.floor(rnd() * leafMats.length)]);
    leaf.position.set(b.x, b.y, b.z);
    leaf.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
    g.add(leaf);
  }
  g.scale.setScalar(scale);
  return g;
}

function buildPlants() {
  const specs = [
    { x: -9.55, z: -5.55, s: 1.15 },
    { x: 9.55, z: -5.55, s: 1.1 },
    { x: -9.9, z: 4.4, s: 0.9 },
    { x: 9.9, z: 4.4, s: 0.9 },
  ];
  for (const spec of specs) {
    const plant = makePlant(spec.s);
    plant.position.set(spec.x, 0, spec.z);
    scene.add(plant);
  }
}

function buildAmbientLights() {
  const hemi = new THREE.HemisphereLight(0x9a8fc7, 0x0a1a17, 0.95);
  scene.add(hemi);
  const dir = new THREE.DirectionalLight(0xc3b8ff, 1.25);
  dir.position.set(-7, 14, 10);
  scene.add(dir);
  const warmFill = new THREE.DirectionalLight(0xffc48a, 0.4);
  warmFill.position.set(8, 6, -4);
  scene.add(warmFill);
  hemiLight = hemi;
  sunLight = dir;
  warmFillLight = warmFill;
}

/* --------------------------------------------------------------------------
   AI 워크스테이션 (책상 + 모니터 + 의자 + 스탠드 + 링 + 코어 + 명판)
   -------------------------------------------------------------------------- */
function createLabel(member) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'scene-label';
  btn.dataset.memberId = member.id;
  btn.style.setProperty('--label-color', member.color);

  const top = document.createElement('span');
  top.className = 'sl-top';
  const emoji = document.createElement('span');
  emoji.className = 'sl-emoji';
  emoji.setAttribute('aria-hidden', 'true');
  emoji.textContent = member.emoji;
  const name = document.createElement('strong');
  name.className = 'sl-name';
  name.textContent = member.name;
  top.append(emoji, name);

  const role = document.createElement('span');
  role.className = 'sl-role';
  role.textContent = member.role;

  const status = document.createElement('span');
  status.className = 'sl-status is-idle';
  const dot = document.createElement('i');
  dot.className = 'sl-status-dot';
  dot.setAttribute('aria-hidden', 'true');
  const statusText = document.createElement('span');
  statusText.className = 'sl-status-text';
  statusText.textContent = STATUS_LABEL.idle;
  status.append(dot, statusText);

  btn.append(top, role, status);
  return { btn, emoji, name, role, status, statusText };
}

/* --------------------------------------------------------------------------
   롤렉스 부티크 디스플레이 — AI 책상마다 워치 스탠드와 롤렉스 워치
   (모니터 · 키보드 · 스탠드 · 오브를 대신한다)
   -------------------------------------------------------------------------- */

const WATCH_CASE_R = 0.105;

/* 멤버별 롤렉스 모델 */
const WATCH_SPECS = {
  pickle: {
    model: 'GMT-MASTER II',
    nick: '루트비어',
    caseMetal: 'everose',
    linkMain: 'everose',
    linkSide: 'steel',
    bracelet: 'oyster',
    bezel: 'gmt_split',
    dial: { style: 'sunburst', base: '#0a0a0c', light: '#242028', dark: '#040406', txt: '#e9cfae' },
    date: true,
    cyclops: true,
    gmtHand: true,
    second: '#d7b477',
    accent: '#c98a6d',
    crownGuards: true,
  },
  gemini: {
    model: 'DATEJUST',
    nick: '데이저스트',
    caseMetal: 'steel',
    linkMain: 'steel',
    linkSide: 'steel',
    bracelet: 'jubilee',
    bezel: 'fluted',
    dial: { style: 'sunburst', base: '#12498f', light: '#3f8ede', dark: '#062246', txt: '#f0f4f8' },
    date: true,
    cyclops: true,
    second: '#d9dde2',
    accent: '#3f8ede',
    crownGuards: false,
  },
  gpt: {
    model: 'SUBMARINER',
    nick: '청콤',
    caseMetal: 'gold',
    linkMain: 'gold',
    linkSide: 'steel',
    bracelet: 'oyster',
    bezel: 'dive_blue',
    dial: { style: 'sunburst', base: '#0c3ea3', light: '#3a7ce0', dark: '#04153f', txt: '#ffffff' },
    date: true,
    cyclops: true,
    second: '#d9b25f',
    accent: '#2a6bd8',
    crownGuards: true,
  },
  claude: {
    model: 'SUBMARINER',
    nick: '흑콤',
    caseMetal: 'gold',
    linkMain: 'gold',
    linkSide: 'steel',
    bracelet: 'oyster',
    bezel: 'dive_black',
    dial: { style: 'flat', base: '#08080a', light: '#1a1a1e', dark: '#020203', txt: '#f2f2f2' },
    date: true,
    cyclops: true,
    second: '#d9b25f',
    accent: '#d9b25f',
    crownGuards: true,
  },
  perplexity: {
    model: 'YACHT-MASTER',
    nick: '요트마스터',
    caseMetal: 'platinum',
    linkMain: 'platinum',
    linkSide: 'platinum',
    bracelet: 'oysterflex',
    bezel: 'yacht',
    dial: { style: 'flat', base: '#343a42', light: '#596370', dark: '#1d2228', txt: '#f4f6f8' },
    date: true,
    cyclops: true,
    second: '#e0403a',
    accent: '#e0403a',
    crownGuards: false,
  },
  muse: {
    model: 'COSMOGRAPH',
    nick: '데이토나',
    caseMetal: 'steel',
    linkMain: 'steel',
    linkSide: 'steel',
    bracelet: 'oyster',
    bezel: 'tachymeter',
    dial: { style: 'flat', base: '#f1efe8', light: '#ffffff', dark: '#dcd8cc', txt: '#141416' },
    date: false,
    cyclops: false,
    chrono: true,
    second: '#141416',
    accent: '#141416',
    crownGuards: false,
  },
  groq: {
    model: 'SUBMARINER',
    nick: '스타벅스',
    caseMetal: 'steel',
    linkMain: 'steel',
    linkSide: 'steel',
    bracelet: 'oyster',
    bezel: 'dive_green',
    dial: { style: 'sunburst', base: '#0d5c33', light: '#2fae6a', dark: '#04301b', txt: '#f2f7f3' },
    date: true,
    cyclops: true,
    second: '#d9dde2',
    accent: '#f97316',
    crownGuards: true,
  },
  openrouter: {
    model: 'DAY-DATE',
    nick: '프레지던트',
    caseMetal: 'gold',
    linkMain: 'gold',
    linkSide: 'gold',
    bracelet: 'president',
    bezel: 'fluted_gold',
    dial: { style: 'sunburst', base: '#2b1554', light: '#7c5ce0', dark: '#120827', txt: '#f4ecff' },
    date: true,
    cyclops: true,
    second: '#e8cf8f',
    accent: '#a78bfa',
    crownGuards: false,
  },
};

const WATCH_SPEC_DEFAULT = {
  model: 'OYSTER PERPETUAL',
  nick: '드레스 워치',
  caseMetal: 'gold',
  linkMain: 'gold',
  linkSide: 'gold',
  bracelet: 'leather',
  bezel: 'fluted_gold',
  dial: { style: 'sunburst', base: '#0b3b2c', light: '#1d7d5e', dark: '#04221a', txt: '#f6e7bd' },
  date: true,
  cyclops: true,
  second: '#f0dca8',
  accent: '#1d7d5e',
  crownGuards: false,
};

function watchSpecFor(member) {
  return WATCH_SPECS[member && member.id] || WATCH_SPEC_DEFAULT;
}

/* --- 금속 반사용 환경맵 (부티크 조명 = 어두운 방 + 따뜻한 소프트박스) --------- */
let watchEnvRT = null;
let watchEnvSource = null;

function makeWatchEnvSource() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, 0, 512);
  bg.addColorStop(0, '#1a2233');
  bg.addColorStop(0.45, '#0a0f18');
  bg.addColorStop(1, '#03060a');
  g.fillStyle = bg;
  g.fillRect(0, 0, 1024, 512);

  // 부티크 소프트박스 (따뜻한 띠 조명)
  const strips = [
    { y: 58, h: 26, a: 0.95, w: 760, x: 120, color: '255,238,205' },
    { y: 118, h: 12, a: 0.5, w: 520, x: 300, color: '255,225,180' },
    { y: 300, h: 10, a: 0.28, w: 900, x: 60, color: '215,232,255' },
    { y: 372, h: 18, a: 0.45, w: 420, x: 480, color: '255,226,186' },
  ];
  for (const s of strips) {
    const grad = g.createLinearGradient(0, s.y, 0, s.y + s.h);
    grad.addColorStop(0, `rgba(${s.color},0)`);
    grad.addColorStop(0.5, `rgba(${s.color},${s.a})`);
    grad.addColorStop(1, `rgba(${s.color},0)`);
    g.fillStyle = grad;
    g.fillRect(s.x, s.y, s.w, s.h);
  }
  // 좌우의 밝은 기둥 (쇼케이스 유리 반사)
  for (const x of [96, 512, 900]) {
    const grad = g.createLinearGradient(x - 40, 0, x + 40, 0);
    grad.addColorStop(0, 'rgba(255,246,226,0)');
    grad.addColorStop(0.5, 'rgba(255,248,232,0.32)');
    grad.addColorStop(1, 'rgba(255,246,226,0)');
    g.fillStyle = grad;
    g.fillRect(x - 40, 150, 80, 250);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getWatchEnv() {
  if (watchEnvRT) return watchEnvRT.texture;
  if (!renderer) return null;
  try {
    if (!watchEnvSource) watchEnvSource = makeWatchEnvSource();
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    watchEnvRT = pmrem.fromEquirectangular(watchEnvSource);
    pmrem.dispose();
  } catch (err) {
    watchEnvRT = null;
  }
  return watchEnvRT ? watchEnvRT.texture : null;
}

/* --- 캔버스 텍스처 헬퍼 ---------------------------------------------------- */
function makeCanvas(size) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

function canvasTexture(canvas, anisotropy) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy || 8;
  return tex;
}

/* 롤렉스 왕관 로고 (5개 뾰족 + 5개 점) */
function drawCrown(g, cx, cy, scale, color) {
  g.save();
  g.translate(cx, cy);
  g.scale(scale, scale);
  g.fillStyle = color;
  // 왕관 몸통
  g.beginPath();
  g.moveTo(-13, 6);
  g.lineTo(-15, -7);
  g.lineTo(-9, 0);
  g.lineTo(-6, -12);
  g.lineTo(-1, -1);
  g.lineTo(0, -14);
  g.lineTo(1, -1);
  g.lineTo(6, -12);
  g.lineTo(9, 0);
  g.lineTo(15, -7);
  g.lineTo(13, 6);
  g.closePath();
  g.fill();
  g.beginPath();
  g.ellipse(0, 9, 13, 3.4, 0, 0, Math.PI * 2);
  g.fill();
  // 왕관 위 다이아몬드 점
  const dots = [
    [-15, -10],
    [-6, -15],
    [0, -18],
    [6, -15],
    [15, -10],
  ];
  for (const [dx, dy] of dots) {
    g.beginPath();
    g.arc(dx, dy, 2.2, 0, Math.PI * 2);
    g.fill();
  }
  g.restore();
}

/* --- 다이얼 텍스처 --------------------------------------------------------- */
function makeRolexDial(spec) {
  const S = 1024;
  const c = makeCanvas(S);
  const g = c.getContext('2d');
  const cx = S / 2;
  const cy = S / 2;
  const R = S / 2;
  const dial = spec.dial;

  g.save();
  g.beginPath();
  g.arc(cx, cy, R, 0, Math.PI * 2);
  g.clip();

  // 바탕
  if (dial.style === 'sunburst') {
    const grad = g.createRadialGradient(cx - R * 0.28, cy - R * 0.34, R * 0.04, cx, cy, R * 1.06);
    grad.addColorStop(0, dial.light);
    grad.addColorStop(0.42, dial.base);
    grad.addColorStop(1, dial.dark);
    g.fillStyle = grad;
    g.fillRect(0, 0, S, S);
    const rays = 320;
    for (let i = 0; i < rays; i += 1) {
      const a = (i / rays) * Math.PI * 2;
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(a) * R * 1.3, cy + Math.sin(a) * R * 1.3);
      g.lineWidth = 2.6;
      g.strokeStyle = i % 2 === 0 ? 'rgba(255,255,255,0.055)' : 'rgba(0,0,0,0.07)';
      g.stroke();
    }
  } else {
    g.fillStyle = dial.base;
    g.fillRect(0, 0, S, S);
    const grad = g.createRadialGradient(cx - R * 0.30, cy - R * 0.36, R * 0.1, cx, cy, R * 1.02);
    grad.addColorStop(0, 'rgba(255,255,255,0.16)');
    grad.addColorStop(0.55, 'rgba(255,255,255,0.02)');
    grad.addColorStop(1, 'rgba(0,0,0,0.22)');
    g.fillStyle = grad;
    g.fillRect(0, 0, S, S);
    g.strokeStyle = 'rgba(255,255,255,0.06)';
    g.lineWidth = 1.6;
    for (let i = 0; i < 6; i += 1) {
      g.beginPath();
      g.arc(cx, cy, R * (0.18 + i * 0.14), 0, Math.PI * 2);
      g.stroke();
    }
  }

  // 미닛 트랙
  g.strokeStyle = dial.txt;
  g.globalAlpha = 0.55;
  for (let i = 0; i < 60; i += 1) {
    const a = (i / 60) * Math.PI * 2;
    const inner = R * (i % 5 === 0 ? 0.925 : 0.948);
    g.lineWidth = i % 5 === 0 ? 3.4 : 1.6;
    g.beginPath();
    g.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
    g.lineTo(cx + Math.cos(a) * R * 0.975, cy + Math.sin(a) * R * 0.975);
    g.stroke();
  }
  g.globalAlpha = 1;

  const lume = spec.chrono ? '#f4f4f4' : '#eef6ff';
  const frame = spec.chrono ? '#2a2a2c' : dial.txt;

  // 아워 인덱스
  for (let h = 0; h < 12; h += 1) {
    if (spec.date && h === 3) continue;
    const a = (h / 12) * Math.PI * 2 - Math.PI / 2;
    g.save();
    g.translate(cx, cy);
    g.rotate(a);
    const wide = spec.chrono ? 0.028 : 0.034;
    const tall = h === 0 ? 0.115 : 0.098;
    const draw = (offsetX) => {
      g.fillStyle = frame;
      g.fillRect(-wide * R * 0.5 + offsetX, -R * 0.905, wide * R, tall * R);
      g.fillStyle = lume;
      g.fillRect(
        -wide * R * 0.5 + offsetX + R * 0.006,
        -R * 0.898,
        wide * R - R * 0.012,
        (tall - 0.012) * R,
      );
    };
    if (h === 0) {
      draw(-R * 0.032);
      draw(R * 0.032);
    } else if (spec.chrono || h === 6 || h === 9) {
      draw(0);
    } else {
      draw(0);
    }
    g.restore();
  }

  // 데이토나 서브 다이얼 3개 (3 · 6 · 9시)
  if (spec.chrono) {
    const subs = [
      { a: -Math.PI / 2 + Math.PI / 2, r: 0.50, label: '30' },
      { a: -Math.PI / 2 + Math.PI, r: 0.50, label: '60' },
      { a: -Math.PI / 2 + (Math.PI * 3) / 2, r: 0.50, label: '12' },
    ];
    for (const sub of subs) {
      const sx = cx + Math.cos(sub.a) * R * sub.r;
      const sy = cy + Math.sin(sub.a) * R * sub.r;
      const sr = R * 0.215;
      g.fillStyle = '#111113';
      g.beginPath();
      g.arc(sx, sy, sr, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(240,240,240,0.55)';
      g.lineWidth = 2;
      g.beginPath();
      g.arc(sx, sy, sr * 0.86, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = 'rgba(245,245,245,0.8)';
      for (let i = 0; i < 20; i += 1) {
        const a2 = (i / 20) * Math.PI * 2;
        g.lineWidth = i % 5 === 0 ? 3 : 1.4;
        g.beginPath();
        g.moveTo(sx + Math.cos(a2) * sr * 0.92, sy + Math.sin(a2) * sr * 0.92);
        g.lineTo(sx + Math.cos(a2) * sr * 0.78, sy + Math.sin(a2) * sr * 0.78);
        g.stroke();
      }
      g.fillStyle = '#f2f2f2';
      g.font = `600 ${Math.round(R * 0.085)}px "Helvetica Neue", Arial, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(sub.label, sx, sy - sr * 0.55);
    }
    // 레드 스펙 글자
    g.fillStyle = '#c8352b';
    g.font = `700 ${Math.round(R * 0.062)}px "Helvetica Neue", Arial, sans-serif`;
    g.textAlign = 'center';
    g.fillText('DAYTONA', cx, cy + R * 0.30);
  }

  // 날짜창 (3시)
  if (spec.date) {
    const dw = R * 0.20;
    const dh = R * 0.135;
    const dx = cx + R * 0.615;
    g.fillStyle = '#f7f6f2';
    g.fillRect(dx - dw / 2, cy - dh / 2, dw, dh);
    g.strokeStyle = spec.chrono ? '#2a2a2c' : dial.txt;
    g.lineWidth = 3;
    g.strokeRect(dx - dw / 2, cy - dh / 2, dw, dh);
    g.fillStyle = '#121214';
    g.font = `700 ${Math.round(dh * 0.82)}px "Helvetica Neue", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('16', dx, cy + dh * 0.04);
  }

  // 12시 로고 · 텍스트
  const txt = dial.txt;
  drawCrown(g, cx, cy - R * 0.545, R * 0.0075, txt);
  g.fillStyle = txt;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `700 ${Math.round(R * 0.098)}px Georgia, "Times New Roman", serif`;
  g.fillText('ROLEX', cx, cy - R * 0.415);

  g.font = `600 ${Math.round(R * 0.050)}px "Helvetica Neue", Arial, sans-serif`;
  const isYacht = spec.bezel === 'yacht';
  if (isYacht) {
    g.fillStyle = '#d8403a';
    g.fillText('YACHT-MASTER', cx, cy + R * 0.40);
  } else if (spec.chrono) {
    g.fillText('COSMOGRAPH', cx, cy + R * 0.72);
  } else {
    g.fillText(spec.model, cx, cy + R * 0.42);
  }

  g.fillStyle = isYacht ? txt : txt;
  g.font = `500 ${Math.round(R * 0.038)}px "Helvetica Neue", Arial, sans-serif`;
  g.fillText('OYSTER PERPETUAL', cx, cy - R * 0.315);
  g.fillText(isYacht ? 'PLATINUM' : 'SUPERLATIVE CHRONOMETER', cx, cy + R * 0.62);
  g.fillText('OFFICIALLY CERTIFIED', cx, cy + R * 0.685);

  // 다이얼 가장자리 그림자
  const edge = g.createRadialGradient(cx, cy, R * 0.72, cx, cy, R);
  edge.addColorStop(0, 'rgba(0,0,0,0)');
  edge.addColorStop(1, 'rgba(0,0,0,0.42)');
  g.fillStyle = edge;
  g.fillRect(0, 0, S, S);

  g.restore();
  return canvasTexture(c, 8);
}

/* --- 베젤 인서트 텍스처 ----------------------------------------------------- */
function bezelBase(g, S, innerRatio, colorTop, colorBottom) {
  const cx = S / 2;
  const cy = S / 2;
  const R = S / 2;
  const rin = R * innerRatio;
  const ring = (fill) => {
    g.beginPath();
    g.arc(cx, cy, R, 0, Math.PI * 2);
    g.arc(cx, cy, rin, 0, Math.PI * 2, true);
    g.closePath();
    g.fillStyle = fill;
    g.fill();
  };
  if (colorBottom === undefined || colorBottom === colorTop) {
    ring(colorTop);
  } else {
    // 18시 방향(위) 색 / 6시 방향(아래) 색
    g.save();
    g.beginPath();
    g.arc(cx, cy, R, 0, Math.PI * 2);
    g.arc(cx, cy, rin, 0, Math.PI * 2, true);
    g.clip();
    g.fillStyle = colorBottom;
    g.fillRect(0, cy, S, cy);
    g.fillStyle = colorTop;
    g.fillRect(0, 0, S, cy);
    g.restore();
  }
  return { cx, cy, R, rin };
}

function ringText(g, cx, cy, radius, angleDeg, text, opts) {
  const o = opts || {};
  g.save();
  g.translate(cx, cy);
  g.rotate((angleDeg * Math.PI) / 180);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = o.color || '#f3e3bd';
  g.font = `${o.weight || 700} ${o.size}px "Helvetica Neue", Arial, sans-serif`;
  g.fillText(text, 0, -radius);
  g.restore();
}

function makeBezelInsert(spec) {
  const S = 1024;
  const c = makeCanvas(S);
  const g = c.getContext('2d');
  const kind = spec.bezel;

  if (kind === 'gmt_split') {
    const { cx, cy, R, rin } = bezelBase(g, S, 0.80, '#5b3623', '#0a0a0c');
    // 분할선 (금장)
    g.strokeStyle = '#d9b25f';
    g.lineWidth = 6;
    g.beginPath();
    g.moveTo(cx, cy - R);
    g.lineTo(cx, cy - rin);
    g.moveTo(cx, cy + R);
    g.lineTo(cx, cy + rin);
    g.stroke();
    // 24시간 눈금
    for (let i = 0; i < 24; i += 1) {
      const a = (i / 24) * 360;
      if (i % 2 === 0) {
        ringText(g, cx, cy, R * 0.905, a, String(i === 0 ? 24 : i), { size: Math.round(R * 0.13), color: '#f0d9a8' });
      } else {
        g.save();
        g.translate(cx, cy);
        g.rotate((a * Math.PI) / 180);
        g.fillStyle = '#f0d9a8';
        g.fillRect(-4, -R * 0.95, 8, R * 0.09);
        g.restore();
      }
    }
    // 12시 위치 삼각형 (발광점)
    g.save();
    g.translate(cx, cy - R * 0.9);
    g.fillStyle = '#f7f2e2';
    g.beginPath();
    g.moveTo(0, -18);
    g.lineTo(16, 14);
    g.lineTo(-16, 14);
    g.closePath();
    g.fill();
    g.restore();
  } else if (kind === 'dive_blue' || kind === 'dive_black' || kind === 'dive_green') {
    const fill = kind === 'dive_blue' ? '#123a9e' : kind === 'dive_green' ? '#0f6b3a' : '#0a0a0c';
    const { cx, cy, R, rin } = bezelBase(g, S, 0.80, fill);
    for (let i = 0; i < 60; i += 1) {
      const a = (i / 60) * 360;
      const major = i % 5 === 0;
      g.save();
      g.translate(cx, cy);
      g.rotate((a * Math.PI) / 180);
      g.fillStyle = '#d9b25f';
      g.fillRect(major ? -5 : -2.4, -R * 0.955, major ? 10 : 4.8, R * (major ? 0.09 : 0.05));
      g.restore();
    }
    for (let i = 10; i <= 50; i += 10) {
      ringText(g, cx, cy, R * 0.855, i * 6, String(i), { size: Math.round(R * 0.135), color: '#f0d9a8' });
    }
    // 12시 삼각형 + 펄
    g.save();
    g.translate(cx, cy - R * 0.875);
    g.fillStyle = '#f2ead2';
    g.beginPath();
    g.moveTo(0, -20);
    g.lineTo(18, 12);
    g.lineTo(-18, 12);
    g.closePath();
    g.fill();
    g.beginPath();
    g.arc(0, 34, 15, 0, Math.PI * 2);
    g.fillStyle = '#e9f4ff';
    g.fill();
    g.restore();
  } else if (kind === 'tachymeter') {
    const { cx, cy, R } = bezelBase(g, S, 0.78, '#0a0a0c');
    const values = [60, 65, 70, 75, 80, 90, 100, 120, 140, 160, 180, 200, 240, 300, 400];
    for (let i = 0; i < 72; i += 1) {
      const a = (i / 72) * 360;
      g.save();
      g.translate(cx, cy);
      g.rotate((a * Math.PI) / 180);
      g.fillStyle = 'rgba(245,245,245,0.85)';
      const major = i % 6 === 0;
      g.fillRect(major ? -4 : -2, -R * 0.955, major ? 8 : 4, R * (major ? 0.07 : 0.04));
      g.restore();
    }
    for (let i = 0; i < values.length; i += 1) {
      // 타키미터 눈금은 60초에서 시작해 시계방향으로 촘촘해진다
      const ratio = 60 / values[i];
      const a = ratio * 360;
      if (a > -1 && a < 361) {
        ringText(g, cx, cy, R * 0.86, a, String(values[i]), {
          size: Math.round(R * 0.105),
          color: '#f5f5f5',
          weight: 600,
        });
      }
    }
  } else if (kind === 'yacht') {
    const { cx, cy, R } = bezelBase(g, S, 0.78, '#b9bfc6');
    // 입체감 있는 광택 눈금
    for (let i = 0; i < 60; i += 1) {
      const a = (i / 60) * 360;
      const major = i % 5 === 0;
      g.save();
      g.translate(cx, cy);
      g.rotate((a * Math.PI) / 180);
      g.fillStyle = 'rgba(255,255,255,0.95)';
      g.fillRect(major ? -5 : -2, -R * 0.955, major ? 10 : 4, R * (major ? 0.085 : 0.045));
      g.fillStyle = 'rgba(90,98,108,0.55)';
      g.fillRect(major ? -5 : -2, -R * 0.87, major ? 10 : 4, R * 0.014);
      g.restore();
    }
    for (let i = 0; i < 12; i += 1) {
      ringText(g, cx, cy, R * 0.845, i * 30, String(i === 0 ? 60 : i * 5), {
        size: Math.round(R * 0.125),
        color: '#fbfcfe',
        weight: 700,
      });
    }
  } else {
    return null;
  }
  return canvasTexture(c, 8);
}

function makeFlutedTexture(spec) {
  const S = 1024;
  const c = makeCanvas(S);
  const g = c.getContext('2d');
  const cx = S / 2;
  const cy = S / 2;
  const R = S / 2;
  const rin = R * 0.76;
  g.clearRect(0, 0, S, S);
  const gold = spec.bezel === 'fluted_gold' || spec.caseMetal === 'gold';
  const flutes = 64;
  for (let i = 0; i < flutes; i += 1) {
    const a0 = (i / flutes) * Math.PI * 2;
    const a1 = ((i + 1) / flutes) * Math.PI * 2;
    const grad = g.createLinearGradient(
      cx + Math.cos(a0) * rin,
      cy + Math.sin(a0) * rin,
      cx + Math.cos(a1) * R,
      cy + Math.sin(a1) * R,
    );
    if (gold) {
      grad.addColorStop(0, '#8c6b22');
      grad.addColorStop(0.4, '#f6e3ac');
      grad.addColorStop(0.7, '#d9b25f');
      grad.addColorStop(1, '#7d5f1c');
    } else {
      grad.addColorStop(0, '#7b848c');
      grad.addColorStop(0.4, '#ffffff');
      grad.addColorStop(0.7, '#cfd6dc');
      grad.addColorStop(1, '#6d757d');
    }
    g.beginPath();
    g.arc(cx, cy, R, a0, a1);
    g.arc(cx, cy, rin, a1, a0, true);
    g.closePath();
    g.fillStyle = grad;
    g.fill();
  }
  return canvasTexture(c, 8);
}

/* --- 유리 반사(글레어) 텍스처 ---------------------------------------------- */
function makeGlareTexture() {
  const S = 256;
  const c = makeCanvas(S);
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  g.save();
  g.translate(S / 2, S / 2);
  g.rotate(-0.6);
  const grad = g.createLinearGradient(0, -S * 0.42, 0, S * 0.42);
  grad.addColorStop(0, 'rgba(255,255,255,0)');
  grad.addColorStop(0.42, 'rgba(255,255,255,0.55)');
  grad.addColorStop(0.52, 'rgba(255,255,255,0.9)');
  grad.addColorStop(0.62, 'rgba(255,255,255,0.35)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.beginPath();
  g.ellipse(0, 0, S * 0.46, S * 0.30, 0, 0, Math.PI * 2);
  g.fill();
  g.restore();
  return canvasTexture(c, 4);
}

/* --- 명판 텍스처 (책상 앞 모델 라벨) --------------------------------------- */
function makePlaqueTexture(spec) {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  const bg = g.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#0e2b24');
  bg.addColorStop(1, '#071612');
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = 'rgba(217,178,95,0.85)';
  g.lineWidth = 6;
  g.strokeRect(10, 10, w - 20, h - 20);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#f2dfae';
  g.font = '700 54px Georgia, "Times New Roman", serif';
  g.fillText('ROLEX', w / 2, h * 0.34);
  g.fillStyle = '#e7e2d2';
  g.font = '600 44px "Helvetica Neue", Arial, sans-serif';
  g.fillText(spec.model, w / 2, h * 0.60);
  g.fillStyle = 'rgba(217,178,95,0.9)';
  g.font = '500 34px "Noto Sans KR", system-ui, sans-serif';
  g.fillText(spec.nick, w / 2, h * 0.83);
  const tex = canvasTexture(c, 8);
  return tex;
}

/* --- 워치 재질 ------------------------------------------------------------- */
function makeWatchMaterials(env) {
  const std = (color, metalness, roughness, extra) => {
    const m = new THREE.MeshStandardMaterial({
      color,
      metalness,
      roughness,
      envMap: env,
      envMapIntensity: 1.25,
    });
    if (extra) Object.assign(m, extra);
    return m;
  };
  return {
    steel: std(0xd9dee3, 1, 0.16),
    steelBrushed: std(0xc2c9d0, 1, 0.36),
    gold: std(0xd9b25f, 1, 0.15),
    everose: std(0xc9895f, 1, 0.17),
    platinum: std(0xd6dbe0, 1, 0.13),
    caseBlack: std(0x101216, 0.85, 0.28),
    lume: new THREE.MeshStandardMaterial({
      color: 0xeef7ff,
      emissive: 0xbcd8ff,
      emissiveIntensity: 0.5,
      roughness: 0.5,
      metalness: 0,
    }),
    red: std(0xd93a34, 0.55, 0.28),
    rubber: new THREE.MeshStandardMaterial({ color: 0x14161a, metalness: 0.15, roughness: 0.78, envMap: env, envMapIntensity: 0.5 }),
    leather: new THREE.MeshStandardMaterial({ color: 0x2a1a12, metalness: 0.1, roughness: 0.72, envMap: env, envMapIntensity: 0.45 }),
    velvet: new THREE.MeshStandardMaterial({ color: 0x073229, metalness: 0.05, roughness: 0.92 }),
    velvetTrim: new THREE.MeshStandardMaterial({ color: 0x0b4a3a, metalness: 0.08, roughness: 0.85 }),
    crystal: new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0,
      roughness: 0.02,
      transparent: true,
      opacity: 0.12,
      clearcoat: 1,
      clearcoatRoughness: 0.03,
      envMap: env,
      envMapIntensity: 1.8,
      depthWrite: false,
    }),
  };
}

function watchMetal(name, M) {
  return M[name] || M.steel;
}

/* --- 손 (바늘) ------------------------------------------------------------- */
function makeHandMesh(len, width, thick, mat, lumeMat, lumeLenRatio) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(width, len, thick), mat);
  body.position.y = len / 2;
  g.add(body);
  if (lumeMat) {
    const lume = new THREE.Mesh(
      new THREE.BoxGeometry(width * 0.55, len * (lumeLenRatio || 0.62), thick * 0.6),
      lumeMat,
    );
    lume.position.set(0, len * 0.52, thick * 0.55);
    g.add(lume);
  }
  // 중심 축
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(width * 0.55, width * 0.55, thick * 1.6, 16), mat);
  hub.rotation.x = Math.PI / 2;
  g.add(hub);
  return g;
}

function makeMercedesTip(len, width, thick, mat, lumeMat) {
  const g = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(width * 1.15, thick * 0.55, 8, 24), mat);
  ring.position.set(0, len * 0.78, thick * 0.6);
  g.add(ring);
  const inner = new THREE.Mesh(new THREE.CircleGeometry(width * 0.95, 20), lumeMat);
  inner.position.set(0, len * 0.78, thick * 0.62);
  g.add(inner);
  for (let i = 0; i < 3; i += 1) {
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(width * 0.22, width * 1.9, thick * 1.1), mat);
    spoke.position.set(0, len * 0.78, thick * 0.9);
    spoke.rotation.z = (i / 3) * Math.PI;
    g.add(spoke);
  }
  return g;
}

/* --- 브레이슬릿 ------------------------------------------------------------ */
function buildBracelet(spec, M) {
  const g = new THREE.Group();
  const kind = spec.bracelet;
  const rows = 8;

  const pathPoint = (t, dir) => {
    const y = 0.098 + 0.132 * Math.sin((t * Math.PI) / 2);
    const z = 0.020 - 0.098 * (1 - Math.cos((t * Math.PI) / 2));
    return new THREE.Vector3(0, y * dir, z);
  };

  const centerMat = watchMetal(spec.linkMain, M);
  const sideMat = watchMetal(spec.linkSide, M);

  for (const dir of [1, -1]) {
    for (let i = 0; i < rows; i += 1) {
      const t0 = i / rows;
      const t1 = (i + 1) / rows;
      const p0 = pathPoint(t0, dir);
      const p1 = pathPoint(t1, dir);
      const mid = p0.clone().add(p1).multiplyScalar(0.5);
      const dirVec = p1.clone().sub(p0);
      const segLen = dirVec.length();
      const taper = 1 - (i / rows) * 0.24;
      const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dirVec.clone().normalize());

      if (kind === 'oysterflex') {
        const pad = new THREE.Mesh(new THREE.BoxGeometry(0.066 * taper, segLen * 1.02, 0.014), M.rubber);
        pad.position.copy(mid);
        pad.quaternion.copy(quat);
        g.add(pad);
        if (i === 0) {
          const end = new THREE.Mesh(new THREE.BoxGeometry(0.062, segLen * 0.9, 0.016), centerMat);
          end.position.copy(mid);
          end.quaternion.copy(quat);
          g.add(end);
        }
      } else if (kind === 'leather') {
        const pad = new THREE.Mesh(new THREE.BoxGeometry(0.064 * taper, segLen * 1.02, 0.012), M.leather);
        pad.position.copy(mid);
        pad.quaternion.copy(quat);
        g.add(pad);
        const stitch = new THREE.Mesh(new THREE.BoxGeometry(0.004, segLen * 0.94, 0.013), sideMat);
        for (const sx of [-0.024 * taper, 0.024 * taper]) {
          const s = stitch.clone();
          s.position.copy(mid).add(new THREE.Vector3(sx, 0, 0.001));
          s.quaternion.copy(quat);
          g.add(s);
        }
      } else if (kind === 'jubilee') {
        const cols = [
          { w: 0.024, x: -0.029, mat: sideMat },
          { w: 0.016, x: -0.008, mat: centerMat },
          { w: 0.018, x: 0.008, mat: centerMat },
          { w: 0.024, x: 0.029, mat: sideMat },
        ];
        for (const col of cols) {
          const link = new THREE.Mesh(new THREE.BoxGeometry(col.w * taper, segLen * 0.82, 0.013), col.mat);
          link.position.copy(mid).add(new THREE.Vector3(col.x * taper, 0, 0));
          link.quaternion.copy(quat);
          g.add(link);
        }
      } else if (kind === 'president') {
        // 프레지던트: 가운데 세 줄은 반원형으로 둥글고 양끝은 납작한 5열 링크
        const cols = [
          { w: 0.019, x: -0.029, mat: sideMat },
          { w: 0.012, x: -0.013, mat: centerMat },
          { w: 0.015, x: 0, mat: centerMat },
          { w: 0.012, x: 0.013, mat: centerMat },
          { w: 0.019, x: 0.029, mat: sideMat },
        ];
        for (const col of cols) {
          const link = new THREE.Mesh(new THREE.BoxGeometry(col.w * taper, segLen * 0.84, 0.012), col.mat);
          link.position.copy(mid).add(new THREE.Vector3(col.x * taper, 0, 0));
          link.quaternion.copy(quat);
          g.add(link);
        }
      } else {
        // 오이스터: 가운데 넓은 링크 + 양쪽 좁은 링크
        const centerW = 0.036 * taper;
        const sideW = 0.022 * taper;
        const center = new THREE.Mesh(new THREE.BoxGeometry(centerW, segLen * 0.86, 0.014), centerMat);
        center.position.copy(mid);
        center.quaternion.copy(quat);
        g.add(center);
        for (const sx of [-1, 1]) {
          const side = new THREE.Mesh(new THREE.BoxGeometry(sideW, segLen * 0.86, 0.012), sideMat);
          side.position.copy(mid).add(new THREE.Vector3(sx * (centerW / 2 + sideW / 2 + 0.001), 0, 0));
          side.quaternion.copy(quat);
          g.add(side);
        }
      }
    }
  }
  return g;
}

/* --- 워치 본체 ------------------------------------------------------------- */
function buildRolexWatch(spec, M, env) {
  const root = new THREE.Group();
  const R = WATCH_CASE_R;
  const caseMat = watchMetal(spec.caseMetal, M);
  const textures = [];

  // 케이스 미들
  const mid = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 0.955, 0.034, 64), caseMat);
  mid.rotation.x = Math.PI / 2;
  root.add(mid);
  // 케이스백
  const back = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.9, R * 0.72, 0.016, 48), caseMat);
  back.rotation.x = Math.PI / 2;
  back.position.z = -0.021;
  root.add(back);
  // 러그 4개
  for (const sy of [-1, 1]) {
    for (const sx of [-1, 1]) {
      const lug = new THREE.Mesh(new THREE.BoxGeometry(0.026, 0.03, 0.022), caseMat);
      lug.position.set(sx * 0.030, sy * R * 0.93, 0.0);
      root.add(lug);
    }
  }
  // 크라운 + 크라운 가드
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.0125, 0.0125, 0.014, 20), caseMat);
  crown.rotation.z = Math.PI / 2;
  crown.position.set(R + 0.004, 0, 0);
  root.add(crown);
  const crownFace = new THREE.Mesh(new THREE.TorusGeometry(0.0105, 0.0028, 8, 20), caseMat);
  crownFace.rotation.y = Math.PI / 2;
  crownFace.position.set(R + 0.0115, 0, 0);
  root.add(crownFace);
  if (spec.crownGuards) {
    for (const sy of [-1, 1]) {
      const guard = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.015, 0.026), caseMat);
      guard.position.set(R - 0.004, sy * 0.020, 0);
      root.add(guard);
    }
  }
  // 크로노그래프 버튼 (데이토나)
  if (spec.chrono) {
    for (const ang of [-0.62, 0.62]) {
      const pusher = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.018, 14), caseMat);
      pusher.rotation.z = Math.PI / 2;
      pusher.position.set(Math.cos(ang) * (R + 0.006), Math.sin(ang) * (R + 0.006), 0);
      root.add(pusher);
    }
  }

  // 다이얼
  const dialTex = makeRolexDial(spec);
  textures.push(dialTex);
  const dial = new THREE.Mesh(
    new THREE.CircleGeometry(R * 0.855, 96),
    new THREE.MeshStandardMaterial({
      map: dialTex,
      metalness: spec.dial.style === 'sunburst' ? 0.32 : 0.12,
      roughness: spec.dial.style === 'sunburst' ? 0.40 : 0.52,
      envMap: env,
      envMapIntensity: 0.55,
    }),
  );
  dial.position.z = 0.0175;
  root.add(dial);

  // 베젤
  const bezel = new THREE.Group();
  bezel.position.z = 0.019;
  const insertTex = spec.bezel === 'fluted' || spec.bezel === 'fluted_gold' ? null : makeBezelInsert(spec);
  if (insertTex) {
    textures.push(insertTex);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(R * 0.80, R * 1.0, 144, 1),
      new THREE.MeshStandardMaterial({
        map: insertTex,
        metalness: 0.18,
        roughness: 0.22,
        envMap: env,
        envMapIntensity: 1.15,
        side: THREE.DoubleSide,
      }),
    );
    ring.position.z = 0.001;
    bezel.add(ring);
  } else {
    const flutedTex = makeFlutedTexture(spec);
    textures.push(flutedTex);
    const fluted = new THREE.Mesh(
      new THREE.RingGeometry(R * 0.755, R * 1.02, 144, 1),
      new THREE.MeshStandardMaterial({
        map: flutedTex,
        metalness: 1,
        roughness: 0.18,
        envMap: env,
        envMapIntensity: 1.5,
        side: THREE.DoubleSide,
      }),
    );
    fluted.position.z = 0.001;
    bezel.add(fluted);
  }
  // 베젤 외곽 테
  const rim = new THREE.Mesh(new THREE.TorusGeometry(R * 1.0, 0.0095, 12, 96), caseMat);
  rim.position.z = 0.004;
  bezel.add(rim);
  root.add(bezel);

  // 유리(사파이어) + 반사 글레어
  const crystal = new THREE.Mesh(new THREE.CircleGeometry(R * 0.845, 96), M.crystal);
  crystal.position.z = 0.031;
  crystal.renderOrder = 6;
  root.add(crystal);
  const glareTex = makeGlareTexture();
  textures.push(glareTex);
  const glare = new THREE.Mesh(
    new THREE.PlaneGeometry(R * 1.5, R * 1.5),
    new THREE.MeshBasicMaterial({
      map: glareTex,
      transparent: true,
      opacity: 0.30,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  glare.position.z = 0.0335;
  glare.renderOrder = 7;
  root.add(glare);

  // 사이클롭스 (3시 날짜 확대 렌즈)
  if (spec.cyclops) {
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.026, 24, 16, 0, Math.PI * 2, 0, 1.15), M.crystal);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(R * 0.585, 0, R * 0.026 + 0.014);
    lens.scale.set(1, 1, 0.6);
    root.add(lens);
  }

  // 바늘 (10시 10분 30초 — 쇼케이스의 클래식한 각도)
  const handsGroup = new THREE.Group();
  handsGroup.position.z = 0.0265;
  const handMat = spec.chrono ? M.caseBlack : caseMat;
  const hour = makeHandMesh(0.056, 0.0105, 0.005, handMat, M.lume, 0.6);
  hour.add(makeMercedesTip(0.056, 0.0105, 0.005, handMat, M.lume));
  const minute = makeHandMesh(0.082, 0.0085, 0.0045, handMat, M.lume, 0.72);
  minute.add(makeMercedesTip(0.082, 0.0085, 0.0045, handMat, M.lume));
  const secondMat = spec.second === '#e0403a' || spec.second === '#141416' ? (spec.second === '#e0403a' ? M.red : M.caseBlack) : caseMat;
  const second = makeHandMesh(0.088, 0.0055, 0.003, secondMat, null, 0);
  const secDot = new THREE.Mesh(new THREE.CircleGeometry(0.0075, 16), secondMat);
  secDot.position.set(0, 0.048, 0.0022);
  second.add(secDot);

  const hourDeg = (10 + 10 / 60 + 30 / 3600) * 30;
  const minuteDeg = (10 + 30 / 60) * 6;
  hour.rotation.z = -(hourDeg * Math.PI) / 180;
  minute.rotation.z = -(minuteDeg * Math.PI) / 180;
  second.rotation.z = -((30 / 60) * 360 * Math.PI) / 180;
  handsGroup.add(hour, minute, second);

  if (spec.gmtHand) {
    const gmt = makeHandMesh(0.072, 0.0062, 0.004, M.red, null, 0);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.0125, 0.026, 12), M.red);
    tip.position.set(0, 0.079, 0);
    gmt.add(tip);
    gmt.rotation.z = -((22 + 4 / 60) * 15 * Math.PI) / 180;
    handsGroup.add(gmt);
  }

  if (spec.chrono) {
    const subAngles = [0, 90, 180];
    subAngles.forEach((deg, i) => {
      const a = ((deg - 90) * Math.PI) / 180;
      const sx = Math.cos(a) * R * 0.43 * 1.16;
      const sy = Math.sin(a) * R * 0.43 * 1.16;
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.0035, R * 0.30, 0.0025), M.caseBlack);
      hand.position.set(sx, sy, 0.0008);
      hand.rotation.z = -0.8 + i * 0.9;
      hand.geometry.translate(0, R * 0.15, 0);
      handsGroup.add(hand);
    });
  }
  root.add(handsGroup);

  // 브레이슬릿
  const bracelet = buildBracelet(spec, M);
  root.add(bracelet);

  return { root, hour, minute, second, glare, textures, dialTex };
}

/* --- 스탠드 + 워치 (책상 위 디스플레이) ------------------------------------ */
function buildWatchDisplay(member) {
  const spec = watchSpecFor(member);
  const env = getWatchEnv();
  const M = makeWatchMaterials(env);

  const group = new THREE.Group();
  const textures = [];

  // 받침대 (딥 에메랄드 + 금장 마감)
  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x0a2620,
    metalness: 0.42,
    roughness: 0.38,
    envMap: env,
    envMapIntensity: 0.8,
  });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.285, 0.305, 0.05, 64), baseMat);
  base.position.y = 0.025;
  group.add(base);
  const baseTrim = new THREE.Mesh(new THREE.TorusGeometry(0.292, 0.0075, 12, 80), M.gold);
  baseTrim.rotation.x = Math.PI / 2;
  baseTrim.position.y = 0.05;
  group.add(baseTrim);
  const baseTop = new THREE.Mesh(new THREE.CircleGeometry(0.285, 64), M.velvet);
  baseTop.rotation.x = -Math.PI / 2;
  baseTop.position.y = 0.0505;
  group.add(baseTop);

  // 기둥
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.085, 0.20, 40), baseMat);
  column.position.y = 0.15;
  group.add(column);
  for (const y of [0.058, 0.245]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(y > 0.1 ? 0.055 : 0.078, 0.0055, 10, 40), M.gold);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y;
    group.add(ring);
  }

  // 크래들 (뒤로 살짝 누운 받침) + C링 벨벳 쿠션
  const cradle = new THREE.Group();
  cradle.position.y = 0.30;
  cradle.rotation.x = -0.22;
  group.add(cradle);

  const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.118, 0.118, 0.042, 48), M.velvet);
  pad.rotation.x = Math.PI / 2;
  pad.position.z = -0.042;
  cradle.add(pad);
  const cushion = new THREE.Mesh(new THREE.TorusGeometry(0.104, 0.034, 20, 60, Math.PI * 1.45), M.velvetTrim);
  // 링의 벌어진 부분(시계가 얹히는 홈)이 아래쪽을 향하도록 돌린다
  cushion.rotation.z = 4.712 - (Math.PI * 1.45) / 2;
  cushion.scale.set(1, 1, 0.60);
  cushion.position.z = -0.040;
  cradle.add(cushion);
  // 쿠션 안쪽 금장 링 (받침 테두리)
  const cradleRim = new THREE.Mesh(new THREE.TorusGeometry(0.126, 0.0045, 10, 64), M.gold);
  cradleRim.position.z = -0.042;
  cradle.add(cradleRim);

  // 워치
  const watch = buildRolexWatch(spec, M, env);
  watch.root.position.z = 0.030;
  watch.root.scale.setScalar(1.08);
  cradle.add(watch.root);
  textures.push(...watch.textures);

  // 부티크 스포트라이트 (따뜻한 조명)
  const spot = new THREE.SpotLight(0xffd9a8, 9, 3.2, 0.36, 0.95, 1.5);
  spot.position.set(0.02, 1.42, 0.42);
  spot.target.position.set(0, 0.30, 0);
  group.add(spot);
  group.add(spot.target);
  const spotHalo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: 0xffd9a8,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  spotHalo.position.set(0, 0.46, -0.16);
  spotHalo.scale.set(0.85, 0.85, 1);
  group.add(spotHalo);

  // 답변 완료 쇼케이스 글로우 — 샴페인 골드 링 + 에메랄드 헤일로 (status 'done' 에서만)
  const doneRingMat = new THREE.MeshBasicMaterial({
    color: 0xf6dda6,
    transparent: true,
    opacity: 0,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const doneRing = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.368, 72), doneRingMat);
  doneRing.rotation.x = -Math.PI / 2;
  doneRing.position.y = 0.053;
  doneRing.renderOrder = 4;
  group.add(doneRing);

  const doneHaloMat = new THREE.SpriteMaterial({
    map: glowTex,
    color: 0x3fe3b0,
    blending: THREE.AdditiveBlending,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    toneMapped: false,
  });
  const doneHalo = new THREE.Sprite(doneHaloMat);
  doneHalo.position.set(0, 0.16, -0.02);
  doneHalo.scale.set(1.55, 1.15, 1);
  group.add(doneHalo);

  // 책상 앞 명판
  const plaqueTex = makePlaqueTexture(spec);
  textures.push(plaqueTex);
  const plaque = new THREE.Group();
  plaque.position.set(0, 0.050, 0.345);
  plaque.rotation.x = -1.02;
  const plate = new THREE.Mesh(
    new THREE.BoxGeometry(0.34, 0.17, 0.012),
    new THREE.MeshStandardMaterial({ color: 0x0a1c17, metalness: 0.5, roughness: 0.4, envMap: env, envMapIntensity: 0.7 }),
  );
  plaque.add(plate);
  const face = new THREE.Mesh(
    new THREE.PlaneGeometry(0.31, 0.145),
    new THREE.MeshBasicMaterial({ map: plaqueTex, toneMapped: false }),
  );
  face.position.z = 0.0065;
  plaque.add(face);
  group.add(plaque);

  return {
    group,
    spec,
    root: watch.root,
    hour: watch.hour,
    minute: watch.minute,
    second: watch.second,
    glare: watch.glare,
    spot,
    spotHalo,
    doneRing,
    doneHalo,
    textures,
  };
}

function createDesk(member) {
  const color = new THREE.Color(member.color || FALLBACK_COLOR);
  const bright = color.clone().lerp(new THREE.Color(0xffffff), 0.22);
  const group = new THREE.Group();
  group.name = `desk-${member.id}`;

  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xc8a253,
    metalness: 0.95,
    roughness: 0.24,
    emissive: 0x3a2a10,
    emissiveIntensity: 0.45,
  });
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x141e24, metalness: 0.8, roughness: 0.34 });
  const emeraldMat = new THREE.MeshStandardMaterial({ color: 0x0d2a24, metalness: 0.25, roughness: 0.5 });
  const marbleMat = new THREE.MeshStandardMaterial({ map: marbleTex, roughness: 0.32, metalness: 0.1 });

  // 책상 상판 (아이보리 대리석 + 골드 트림)
  const top = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.075, 1.0), marbleMat);
  top.position.y = 0.8;
  group.add(top);
  const trim = new THREE.Mesh(new THREE.BoxGeometry(2.09, 0.035, 1.04), goldMat);
  trim.position.y = 0.748;
  group.add(trim);
  // 옆판 다리
  for (const sx of [-0.9, 0.9]) {
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.74, 0.88), darkMetal);
    leg.position.set(sx, 0.37, 0);
    group.add(leg);
  }
  // 뒷 모듈러 패널
  const modesty = new THREE.Mesh(new THREE.BoxGeometry(1.72, 0.42, 0.045), emeraldMat);
  modesty.position.set(0, 0.53, -0.39);
  group.add(modesty);

  // 롤렉스 워치 디스플레이 (모니터 · 키보드 대신)
  const display = buildWatchDisplay(member);
  display.group.position.set(0, 0.8375, -0.06);
  group.add(display.group);


  // 의자
  const chair = makeChair(0x16302d);
  chair.position.z = 0.98;
  group.add(chair);

  // 원형 바닥 글로우 (시그니처 컬러)
  const floorGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.6, 3.6),
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: bright,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  floorGlow.rotation.x = -Math.PI / 2;
  floorGlow.position.set(0, 0.02, 0.1);
  floorGlow.renderOrder = 2;
  group.add(floorGlow);

  const ringMat = new THREE.MeshBasicMaterial({
    color: bright,
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.31, 1.42, 80), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(0, 0.026, 0.1);
  ring.renderOrder = 3;
  group.add(ring);
  const ringOuter = new THREE.Mesh(
    new THREE.RingGeometry(1.58, 1.62, 80),
    ringMat.clone(),
  );
  ringOuter.material.opacity = 0.28;
  ringOuter.rotation.x = -Math.PI / 2;
  ringOuter.position.set(0, 0.024, 0.1);
  ringOuter.renderOrder = 3;
  group.add(ringOuter);


  // 클릭 영역 (보이지 않는 히트박스)
  const hit = new THREE.Mesh(
    new THREE.BoxGeometry(2.7, 3.1, 2.4),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }),
  );
  hit.position.set(0, 1.5, 0.2);
  hit.userData.memberId = member.id;
  group.add(hit);

  scene.add(group);

  const label = createLabel(member);
  if (labelsRoot) labelsRoot.appendChild(label.btn);
  label.btn.addEventListener('click', (event) => {
    event.stopPropagation();
    // 명판을 누르면 3D 카메라가 이동하고, 앱은 그 AI의 답변 카드로 스크롤한다
    activateView(`member:${member.id}`, { scroll: true });
  });

  const desk = {
    id: member.id,
    member,
    group,
    hit,
    label,
    display,
    watch: display.root,
    watchHour: display.hour,
    watchMinute: display.minute,
    watchSecond: display.second,
    watchGlare: display.glare,
    watchSpec: display.spec,
    ring,
    ringOuter,
    floorGlow,
    chair,
    status: member.status || 'idle',
    workMix: member.status === 'working' ? 1 : 0,
    doneMix: member.status === 'done' ? 1 : 0,
    secondAngle: Math.random() * 360,
    x: 0,
    z: 0,
    yaw: 0,
    labelAnchor: new THREE.Vector3(0, 2.42, 0),
    phase: Math.random() * Math.PI * 2,
    lastTransform: '',
    lastOpacity: -1,
  };
  desks.set(member.id, desk);
  hitMeshes.push(hit);
  return desk;
}

function disposeDesk(desk) {
  const idx = hitMeshes.indexOf(desk.hit);
  if (idx >= 0) hitMeshes.splice(idx, 1);
  if (desk.group.parent) desk.group.parent.remove(desk.group);
  desk.group.traverse((node) => {
    if (node.geometry) node.geometry.dispose();
    if (node.material) {
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of mats) mat.dispose();
    }
  });
  if (desk.display && Array.isArray(desk.display.textures)) {
    for (const tex of desk.display.textures) {
      if (tex && typeof tex.dispose === 'function') tex.dispose();
    }
  }
  if (desk.label && desk.label.btn && desk.label.btn.parentNode) {
    desk.label.btn.parentNode.removeChild(desk.label.btn);
  }
  desks.delete(desk.id);
}

function removeDesk(id) {
  const desk = desks.get(id);
  if (desk) disposeDesk(desk);
}

function updateDeskStatus(desk, status) {
  const s = STATUS_LABEL[status] ? status : 'idle';
  desk.status = s;
  desk.label.status.className = `sl-status is-${s}`;
  desk.label.statusText.textContent = STATUS_LABEL[s];
  desk.label.btn.dataset.status = s;
  desk.label.btn.setAttribute(
    'aria-label',
    `${desk.member.name} · ${desk.member.role} · ${STATUS_LABEL[s]} — 이 AI의 책상으로 카메라 이동`,
  );
  desk.label.btn.setAttribute('aria-pressed', desk.id === selectedId ? 'true' : 'false');
}

function layoutDesks() {
  let customIndex = 0;
  for (const member of roster) {
    const desk = desks.get(member.id);
    if (!desk) continue;
    let slot;
    const builtinIndex = BUILTIN_IDS.indexOf(member.id);
    if (isCompact) {
      slot = builtinIndex >= 0 ? DESK_SLOTS_COMPACT[builtinIndex] : CUSTOM_SLOTS_COMPACT[Math.min(5, customIndex)];
      if (builtinIndex < 0) customIndex += 1;
    } else if (builtinIndex >= 0) {
      slot = DESK_SLOTS_WIDE[builtinIndex];
    } else {
      slot = CUSTOM_SLOTS_WIDE[Math.min(5, customIndex)];
      customIndex += 1;
    }
    const yaw = -slot.x * (isCompact ? 0.05 : 0.03);
    desk.x = slot.x;
    desk.z = slot.z;
    desk.yaw = yaw;
    desk.group.position.set(slot.x, 0, slot.z);
    desk.group.rotation.y = yaw;
    desk.labelAnchor.set(slot.x, isCompact ? 2.28 : 2.42, slot.z);
  }
}

function updateTableDisplay() {
  if (!tableGroup) return;
  const customCount = roster.filter((m) => BUILTIN_IDS.indexOf(m.id) < 0).length;
  // 컴팩트 레이아웃에서는 책상이 뒤쪽까지 차므로 회의 테이블은 숨김
  tableGroup.visible = !isCompact;
  if (isCompact) {
    tableGroup.position.set(0, 0, -5.9);
    tableGroup.scale.setScalar(0.66);
  } else {
    tableGroup.position.set(0, 0, -5.15);
    tableGroup.scale.setScalar(1);
  }
  void customCount;
}

/* --------------------------------------------------------------------------
   로스터 반영 · 하단 카메라 필
   -------------------------------------------------------------------------- */
function applyRoster(rawMembers) {
  const list = Array.isArray(rawMembers) ? rawMembers : [];
  const seen = new Set();
  const next = [];
  for (const raw of list) {
    const member = normalizeMember(raw);
    if (!member.id || !member.enabled || seen.has(member.id)) continue;
    seen.add(member.id);
    next.push(member);
  }

  for (const id of Array.from(desks.keys())) {
    if (!seen.has(id)) removeDesk(id);
  }

  for (const member of next) {
    let desk = desks.get(member.id);
    if (
      desk &&
      (desk.member.name !== member.name ||
        desk.member.role !== member.role ||
        desk.member.color !== member.color ||
        desk.member.emoji !== member.emoji)
    ) {
      removeDesk(member.id);
      desk = null;
    }
    if (!desk) desk = createDesk(member);
    desk.member = member;
    updateDeskStatus(desk, member.status);
  }

  roster = next;
  layoutDesks();
  updateTableDisplay();
  rebuildMemberPills();

  if (currentView.indexOf('member:') === 0 && !desks.has(currentView.slice(7))) {
    activateView('overview', { silent: false });
  } else {
    updateActiveControls();
  }
}

function rebuildMemberPills() {
  if (!cameraBar) return;
  for (const old of Array.from(cameraBar.querySelectorAll('[data-member-pill]'))) old.remove();
  for (const member of roster) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cam-pill';
    btn.dataset.view = `member:${member.id}`;
    btn.dataset.memberPill = '1';
    btn.setAttribute('aria-pressed', 'false');
    const dot = document.createElement('i');
    dot.className = 'cam-dot';
    dot.style.background = member.color;
    dot.style.color = member.color;
    dot.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    text.textContent = member.name;
    btn.append(dot, text);
    // 이 pill 은 3D 카메라가 아니라 그 AI의 답변 카드로 데려다준다
    btn.title = `${member.name} 답변 카드로 이동`;
    btn.setAttribute('aria-label', `${member.name} 답변 카드로 이동`);
    cameraBar.appendChild(btn);
  }
  updateActiveControls();
}

function updateActiveControls() {
  if (cameraBar) {
    for (const btn of Array.from(cameraBar.querySelectorAll('.cam-pill'))) {
      const active = btn.dataset.view === currentView;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      if (active && cameraBar.scrollWidth > cameraBar.clientWidth + 4) {
        const cRect = cameraBar.getBoundingClientRect();
        const bRect = btn.getBoundingClientRect();
        if (bRect.left < cRect.left || bRect.right > cRect.right) {
          const target = cameraBar.scrollLeft + (bRect.left - cRect.left) - (cRect.width - bRect.width) / 2;
          try {
            cameraBar.scrollTo({ left: Math.max(0, target), behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
          } catch (err) {
            cameraBar.scrollLeft = Math.max(0, target);
          }
        }
      }
    }
  }
  for (const [id, desk] of desks) {
    const selected = id === selectedId;
    desk.label.btn.classList.toggle('is-selected', selected);
    desk.label.btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
  }
}

/* --------------------------------------------------------------------------
   카메라 시점 · 트윈
   -------------------------------------------------------------------------- */
function getPose(view) {
  const aspect = camera ? camera.aspect : 1.6;
  if (view === 'city') {
    if (isCompact) {
      return {
        pos: new THREE.Vector3(0, 4.2, 7.4),
        target: new THREE.Vector3(0, 4.4, -8),
        fov: 56,
      };
    }
    return {
      pos: new THREE.Vector3(0, 3.2, 5.8),
      target: new THREE.Vector3(0, 3.6, -8),
      fov: 50,
    };
  }
  if (view && view.indexOf('member:') === 0) {
    const id = view.slice(7);
    const desk = desks.get(id);
    if (desk) {
      const yaw = desk.yaw;
      const offset = (isCompact ? new THREE.Vector3(0.16, 1.62, 2.06) : new THREE.Vector3(0.21, 1.66, 1.90)).applyAxisAngle(Y_AXIS, yaw);
      const targetOffset = new THREE.Vector3(0, 1.14, 0.03).applyAxisAngle(Y_AXIS, yaw);
      return {
        pos: new THREE.Vector3(desk.x + offset.x, offset.y, desk.z + offset.z),
        target: new THREE.Vector3(desk.x + targetOffset.x, targetOffset.y, desk.z + targetOffset.z),
        fov: isCompact ? 40 : 38,
      };
    }
  }
  // 전체 뷰
  if (isCompact) {
    return {
      pos: new THREE.Vector3(0, 5.6, 15.4),
      target: new THREE.Vector3(0, 2.35, -0.2),
      fov: 56,
    };
  }
  const baseTarget = new THREE.Vector3(0, 3.6, -2.0);
  const baseOffset = new THREE.Vector3(0, 1.8, 16.9);
  const scale = aspect >= 1.6 ? 1 : Math.min(1.42, 1.6 / Math.max(0.82, aspect));
  return {
    pos: baseTarget.clone().add(baseOffset.clone().multiplyScalar(scale)),
    target: baseTarget,
    fov: 42,
  };
}

function applyPoseInstant(pose) {
  tween = null;
  if (!pose) return;
  controls.enabled = true;
  camera.position.copy(pose.pos);
  if (Math.abs(camera.fov - pose.fov) > 0.01) {
    camera.fov = pose.fov;
    camera.updateProjectionMatrix();
  }
  controls.target.copy(pose.target);
  camera.lookAt(controls.target);
  controls.update();
}

function flyToPose(pose, instant) {
  if (!pose) return;
  if (instant || prefersReducedMotion()) {
    applyPoseInstant(pose);
    return;
  }
  tween = {
    fromPos: camera.position.clone(),
    toPos: pose.pos.clone(),
    fromTarget: controls.target.clone(),
    toTarget: pose.target.clone(),
    fromFov: camera.fov,
    toFov: pose.fov,
    start: performance.now(),
    duration: 950,
  };
  controls.enabled = false;
}

function dispatchSelect(id, opts) {
  const scroll = !(opts && opts.scroll === false);
  try {
    window.dispatchEvent(new CustomEvent(EVENT_SELECT, { detail: { id: id || null, scroll } }));
  } catch (err) {
    /* ignore */
  }
}

function activateView(view, options) {
  const opts = options || {};
  let next = view;
  if (next !== 'overview' && next !== 'city' && String(next).indexOf('member:') !== 0) {
    next = 'overview';
  }
  if (String(next).indexOf('member:') === 0 && !desks.has(next.slice(7))) {
    next = 'overview';
  }
  currentView = next;
  selectedId = next.indexOf('member:') === 0 ? next.slice(7) : null;
  updateActiveControls();
  if (!opts.silent) dispatchSelect(selectedId, { scroll: opts.scroll === true });
  const pose = getPose(next);
  flyToPose(pose, opts.instant);
}

/* --------------------------------------------------------------------------
   매 프레임 애니메이션 · 라벨 투영
   -------------------------------------------------------------------------- */
function updateCameraFrame(now) {
  if (tween) {
    const k = clamp((now - tween.start) / tween.duration, 0, 1);
    const e = easeInOutCubic(k);
    camera.position.lerpVectors(tween.fromPos, tween.toPos, e);
    controls.target.lerpVectors(tween.fromTarget, tween.toTarget, e);
    if (Math.abs(tween.fromFov - tween.toFov) > 0.01) {
      camera.fov = tween.fromFov + (tween.toFov - tween.fromFov) * e;
      camera.updateProjectionMatrix();
    }
    camera.lookAt(controls.target);
    if (k >= 1) {
      tween = null;
      controls.enabled = true;
      controls.update();
    }
  } else {
    controls.update();
  }
}

function updateSceneAnimations(dt, t) {
  const reduce = prefersReducedMotion();
  /* 반딧불이 — 천천히 흔들리며 깜박인다 */
  if (fireflyGroup && fireflyGroup.visible && fireflyBase && !reduce) {
    const attr = fireflyGroup.geometry.getAttribute('position');
    const base = fireflyBase.positions;
    for (let i = 0; i < fireflyBase.count; i += 1) {
      const ph = fireflyBase.phase[i];
      attr.array[i * 3] = base[i * 3] + Math.sin(t * 0.33 + ph * 1.7) * 0.5;
      attr.array[i * 3 + 1] = base[i * 3 + 1] + Math.sin(t * 0.8 + ph) * 0.42;
    }
    attr.needsUpdate = true;
    if (fireflyMat) {
      fireflyMat.size = 1.35 + Math.sin(t * 1.6) * 0.2;
      const baseOpacity = timePalette.current ? timePalette.current.firefly : 0.9;
      fireflyMat.opacity = baseOpacity * (0.62 + 0.38 * Math.sin(t * 2.05));
    }
  }
  for (const desk of desks.values()) {
    const working = desk.status === 'working';
    const done = desk.status === 'done';
    const speed = working ? 2.1 : done ? 1.1 : 0.7;
    const phase = desk.phase;
    const ease = Math.min(1, dt * 2.8);
    // 상태가 바뀌면 조명·초침이 확 돌아가지 않고 0.4초쯤 부드럽게 넘어간다
    desk.workMix += ((working ? 1 : 0) - desk.workMix) * ease;
    desk.doneMix += ((done ? 1 : 0) - desk.doneMix) * ease;
    if (!reduce) {
      desk.chair.rotation.y = Math.sin(t * 0.35 + phase) * 0.035;
      // 초침 — 작업 중인 AI는 눈에 띄게 빨리 스윕한다
      if (desk.watchSecond) {
        desk.secondAngle = (desk.secondAngle + dt * 6 * (1 + desk.workMix * 4.4 + desk.doneMix * 1.1)) % 360;
        desk.watchSecond.rotation.z = -(desk.secondAngle * Math.PI) / 180;
      }
      // 유리 반사의 미세한 흔들림
      if (desk.watchGlare) {
        desk.watchGlare.material.opacity = 0.24 + 0.08 * Math.sin(t * 0.9 + phase);
        desk.watchGlare.rotation.z = Math.sin(t * 0.45 + phase) * 0.04;
      }
    }
    const pulse = 0.5 + 0.5 * Math.sin(t * (1.5 + speed + desk.workMix * 3.6) + phase);
    desk.ring.material.opacity = clamp(0.62 + 0.2 * pulse + 0.18 * desk.workMix, 0, 1);
    desk.ringOuter.material.opacity = 0.16 + 0.12 * pulse + 0.16 * desk.workMix;
    desk.floorGlow.material.opacity = 0.24 + 0.1 * pulse + 0.12 * desk.workMix;
    if (desk.display) {
      const display = desk.display;
      if (display.spotHalo) {
        display.spotHalo.material.opacity = 0.26 + 0.08 * Math.sin(t * 1.7 + phase) + 0.22 * desk.workMix + 0.1 * desk.doneMix;
      }
      // 작업 중: 데스크 스포트라이트를 밝혀 지금 누가 일하는지 한눈에
      if (display.spot) {
        const targetSpot = working ? 19 : done ? 12.5 : 9;
        display.spot.intensity += (targetSpot - display.spot.intensity) * ease;
      }
      // 답변 완료: 페디스털에 샴페인 골드 링 + 에메랄드 글로우
      if (display.doneRing) {
        display.doneRing.material.opacity = desk.doneMix * (0.55 + 0.22 * pulse);
      }
      if (display.doneHalo) {
        display.doneHalo.material.opacity = desk.doneMix * (0.34 + 0.14 * pulse);
      }
    }
  }
  if (tableHolo && tableHolo.visible) {
    const ud = tableHolo.userData || {};
    if (!reduce) {
      if (ud.core) ud.core.rotation.y += dt * 0.5;
      if (ud.wire) {
        ud.wire.rotation.y -= dt * 0.35;
        ud.wire.rotation.x += dt * 0.2;
      }
      if (ud.ring) ud.ring.rotation.z += dt * 0.4;
      if (ud.halo) ud.halo.material.opacity = 0.62 + 0.2 * Math.sin(t * 1.8);
    }
  }
  for (const item of costarLights) {
    if (item.halo && item.halo.material) {
      item.halo.material.opacity = item.baseOpacity + 0.08 * Math.sin(t * 1.7 + item.phase);
    }
  }
}

function updateLabels() {
  if (!labelsRoot) return;
  const w = viewportW;
  const h = viewportH;
  const placed = [];
  for (const desk of desks.values()) {
    const btn = desk.label.btn;
    _v.copy(desk.labelAnchor).project(camera);
    const visible = _v.z > -1 && _v.z < 1 && Math.abs(_v.x) < 1.2 && _v.y > -1.06 && _v.y < 1.06;
    if (!visible) {
      if (btn.style.visibility !== 'hidden') btn.style.visibility = 'hidden';
      continue;
    }
    const dist = camera.position.distanceTo(desk.labelAnchor);
    const opacity = clamp(1.15 - dist * 0.014, 0.6, 1).toFixed(2);
    if (btn.style.visibility === 'hidden') btn.style.visibility = 'visible';
    if (desk.lastOpacity !== opacity) {
      btn.style.opacity = opacity;
      desk.lastOpacity = opacity;
    }
    const boxW = btn.offsetWidth || 130;
    const boxH = btn.offsetHeight || 58;
    // 화면 밖으로 잘리지 않도록 좌우 안쪽으로 붙여 준다
    const minX = boxW / 2 + 8;
    const maxX = Math.max(minX, w - boxW / 2 - 8);
    const x = clamp((_v.x * 0.5 + 0.5) * w, minX, maxX);
    let y = (-_v.y * 0.5 + 0.5) * h;
    // 간단한 겹침 방지: 앞서 배치된 명판과 겹치면 위로 밀어 올림
    const rect = { left: x - boxW / 2, right: x + boxW / 2, top: y - boxH, bottom: y };
    for (let guard = 0; guard < 6; guard += 1) {
      let collision = null;
      for (const other of placed) {
        if (rect.left < other.right + 6 && rect.right > other.left - 6 && rect.top < other.bottom && rect.bottom > other.top) {
          collision = other;
          break;
        }
      }
      if (!collision) break;
      const shift = rect.bottom - collision.top + 8;
      y -= shift;
      rect.top -= shift;
      rect.bottom -= shift;
    }
    placed.push(rect);
    const transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
    if (desk.lastTransform !== transform) {
      btn.style.transform = transform;
      desk.lastTransform = transform;
    }
  }
}

/* --------------------------------------------------------------------------
   포인터 · 리사이즈 · 이벤트
   -------------------------------------------------------------------------- */
let pointerDownInfo = null;
let lastHoverCheck = 0;

function pickDeskFromEvent(event) {
  if (!canvas || !camera) return null;
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return null;
  pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNdc, camera);
  const hits = raycaster.intersectObjects(hitMeshes, false);
  if (hits.length > 0) {
    return hits[0].object.userData.memberId || null;
  }
  return null;
}

function bindCanvasEvents() {
  canvas.addEventListener(
    'pointerdown',
    (event) => {
      if (tween) {
        tween = null;
        controls.enabled = true;
        controls.update();
      }
      pointerDownInfo = { x: event.clientX, y: event.clientY, t: performance.now(), id: event.pointerId };
      canvas.style.cursor = 'grabbing';
    },
    { capture: true },
  );

  canvas.addEventListener(
    'wheel',
    () => {
      if (tween) {
        tween = null;
        controls.enabled = true;
        controls.update();
      }
    },
    { capture: true, passive: true },
  );

  canvas.addEventListener('pointermove', (event) => {
    if (pointerDownInfo) return;
    const now = performance.now();
    if (now - lastHoverCheck < 70) return;
    lastHoverCheck = now;
    const id = pickDeskFromEvent(event);
    const next = id ? 'pointer' : 'grab';
    if (canvas.style.cursor !== next) canvas.style.cursor = next;
  });

  const endPointer = (event) => {
    canvas.style.cursor = 'grab';
    if (!pointerDownInfo) return;
    const info = pointerDownInfo;
    pointerDownInfo = null;
    if (event.type === 'pointercancel') return;
    const moved = Math.hypot(event.clientX - info.x, event.clientY - info.y);
    const elapsed = performance.now() - info.t;
    if (moved > 6 || elapsed > 650) return;
    const id = pickDeskFromEvent(event);
    if (id) activateView(`member:${id}`);
  };
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', () => {
    if (!pointerDownInfo) canvas.style.cursor = 'grab';
  });

  if (cameraBar) {
    cameraBar.addEventListener('click', (event) => {
      const btn = event.target && event.target.closest ? event.target.closest('.cam-pill') : null;
      if (!btn || !btn.dataset.view) return;
      if (btn.dataset.memberPill) {
        // AI 이름 pill → 3D 시점을 바꾸지 않고 그 AI의 답변 카드로 이동한다
        const memberId = btn.dataset.view.indexOf('member:') === 0 ? btn.dataset.view.slice(7) : '';
        if (memberId) {
          try {
            window.dispatchEvent(new CustomEvent(EVENT_MEMBER_PILL, { detail: { id: memberId } }));
          } catch (err) {
            /* ignore */
          }
        }
        btn.classList.remove('is-pressed');
        void btn.offsetWidth;
        btn.classList.add('is-pressed');
        window.setTimeout(() => btn.classList.remove('is-pressed'), 900);
        return;
      }
      if (btn.dataset.view !== currentView) activateView(btn.dataset.view, { scroll: false });
      else {
        // 같은 시점을 다시 누르면 카메라를 기본 구도로 되돌린다
        flyToPose(getPose(btn.dataset.view), false);
      }
    });
  }
}

function onResize() {
  syncStageTopOffset();
  if (!stage || !renderer) return;
  const w = Math.max(1, stage.clientWidth);
  const h = Math.max(1, stage.clientHeight);
  viewportW = w;
  viewportH = h;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(w, h, false);
  if (camera) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  if (reflector) {
    try {
      const pr = Math.min(window.devicePixelRatio || 1, 1.5);
      reflector.getRenderTarget().setSize(Math.max(256, Math.round(w * pr * 0.75)), Math.max(256, Math.round(h * pr * 0.75)));
    } catch (err) {
      /* ignore */
    }
  }
  const nextCompact = w / h < 0.82;
  if (nextCompact !== isCompact) {
    isCompact = nextCompact;
    layoutDesks();
    updateTableDisplay();
    // 시점 전환: 컴팩트 구도에 맞춰 현재 뷰를 다시 적용
    const pose = getPose(currentView);
    applyPoseInstant(pose);
  }
}

/* 상단바는 히어로 위에 겹쳐 있으므로, 그 높이만큼 3D 안내·시간 pill을 아래로 내린다 */
function syncStageTopOffset() {
  if (!stage) return;
  const bar = document.getElementById('topbar');
  const height = bar ? Math.round(bar.getBoundingClientRect().height || 0) : 0;
  const offset = Math.max(72, height + 10);
  stage.style.setProperty('--stage-top-offset', `${offset}px`);
}

function bindWindowEvents() {
  if (typeof ResizeObserver !== 'undefined' && stage) {
    let rafPending = false;
    const ro = new ResizeObserver(() => {
      if (rafPending) return;
      rafPending = true;
      window.requestAnimationFrame(() => {
        rafPending = false;
        onResize();
      });
    });
    ro.observe(stage);
  } else {
    window.addEventListener('resize', onResize);
  }

  if ('IntersectionObserver' in window && stage) {
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) heroVisible = entry.isIntersecting;
      },
      { threshold: 0.02 },
    );
    io.observe(stage);
  }

  window.addEventListener(EVENT_STATE, (event) => {
    const detail = event && event.detail ? event.detail : null;
    if (detail && Array.isArray(detail.members)) applyRoster(detail.members);
  });
}

/* --------------------------------------------------------------------------
   메인 루프 · 부팅
   -------------------------------------------------------------------------- */
function frame(now) {
  window.requestAnimationFrame(frame);
  if (!renderer || !scene || !camera) return;
  if (!heroVisible || document.hidden) {
    lastFrame = now;
    return;
  }
  const rawDt = (now - lastFrame) / 1000;
  lastFrame = now;
  const dt = clamp(rawDt, 0.001, 0.05);
  time += dt;
  if (time - timePalette.lastCheck >= 15) {
    timePalette.lastCheck = time;
    // 서울 실제 시간이 바뀌면(자동 모드) 조명도 서서히 따라간다
    refreshSeoulClock();
  }
  stepTimePalette(dt);

  updateCameraFrame(now);
  updateSceneAnimations(dt, time);
  renderer.render(scene, camera);
  updateLabels();
}

function boot() {
  if (!stage || !canvas || !labelsRoot || !cameraBar) return;
  reduceMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  const initW = Math.max(1, stage.clientWidth || window.innerWidth || 1);
  const initH = Math.max(1, stage.clientHeight || 620);
  isCompact = initW / initH < 0.82;

  try {
    renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
  } catch (err) {
    showFallback('이 브라우저에서는 3D 장면을 표시할 수 없어요. 아래 작업 패널은 그대로 사용할 수 있어요.');
    return;
  }
  if (!renderer || !renderer.getContext()) {
    showFallback('이 브라우저에서는 3D 장면을 표시할 수 없어요. 아래 작업 패널은 그대로 사용할 수 있어요.');
    return;
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(initW, initH, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(42, initW / initH, 0.1, 520);
  camera.position.set(0, 6.4, 14.8);

  controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.075;
  controls.rotateSpeed = 0.62;
  controls.zoomSpeed = 0.85;
  controls.enablePan = false;
  controls.minDistance = 1.1;
  controls.maxDistance = 28;
  controls.minPolarAngle = 0.16;
  controls.maxPolarAngle = Math.PI * 0.52;
  controls.minAzimuthAngle = -2.15;
  controls.maxAzimuthAngle = 2.15;
  controls.target.set(0, 2.1, -2.3);
  controls.update();

  try {
    buildWorld();
  } catch (err) {
    console.error('[3D] 장면 구성 오류', err);
    showFallback('3D 장면을 준비하지 못했어요. 아래 작업 패널은 그대로 사용할 수 있어요.');
    return;
  }

  bindCanvasEvents();
  bindWindowEvents();
  bindTimeModePills();
  bindBackdropPills();
  applyBackdrop(loadBackdropPreference(), { instant: true, persist: false });
  setTimeMode(loadTimeModePreference(), { instant: true, persist: false });
  syncStageTopOffset();
  timePalette.lastCheck = 0;
  viewportW = initW;
  viewportH = initH;
  onResize();

  const initial = window.__pickleOfficeSceneState;
  if (initial && Array.isArray(initial.members)) applyRoster(initial.members);

  activateView('overview', { instant: true, silent: true });

  window.PickleOfficeScene = {
    setView(view, options) {
      const opts = options || {};
      activateView(view, { silent: Boolean(opts.silent), scroll: opts.scroll === true });
    },
    updateRoster(members) {
      applyRoster(members);
    },
    getView() {
      return currentView;
    },
    setTimeMode(mode, options) {
      setTimeMode(mode, options);
    },
    getTimeMode() {
      return { mode: timePalette.mode, resolved: timePalette.resolved, seoulClock: timePalette.clockLabel };
    },
    setBackdrop(mode, options) {
      applyBackdrop(mode, options);
    },
    getBackdrop() {
      return { mode: backdrop.mode, forestVisible: forestGroup ? forestGroup.visible : null, cityVisible: cityGroup ? cityGroup.visible : null };
    },
    getStatusLighting() {
      return Array.from(desks.values()).map((d) => ({
        id: d.id,
        status: d.status,
        workMix: Number(d.workMix.toFixed(3)),
        doneMix: Number(d.doneMix.toFixed(3)),
        spot: d.display && d.display.spot ? Number(d.display.spot.intensity.toFixed(2)) : null,
        secondDeg: Number(d.secondAngle.toFixed(1)),
      }));
    },
    refresh() {
      onResize();
    },
    debug() {
      return {
        isCompact,
        view: currentView,
        viewport: [viewportW, viewportH],
        stage: stage ? [stage.clientWidth, stage.clientHeight] : null,
        aspect: camera ? camera.aspect : null,
        camera: camera ? [camera.position.x, camera.position.y, camera.position.z, camera.fov] : null,
        slots: Array.from(desks.values()).map((d) => [d.id, d.x, d.z]),
      };
    },
  };

  clockStart = performance.now();
  lastFrame = clockStart;
  window.requestAnimationFrame(frame);

  try {
    window.dispatchEvent(new CustomEvent(EVENT_READY));
  } catch (err) {
    /* ignore */
  }
}

boot();
