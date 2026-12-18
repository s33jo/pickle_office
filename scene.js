/* ==========================================================================
   미전실(미래전략기획실) · 3D 숲속 딱정벌레 정원 (scene.js)
   - Three.js r160 (ES Module + importmap, 빌드 도구 없음)
   - 숲속뷰에 어울리는 이끼 낀 그루터기 위, AI마다 다른 장수풍뎅이·사슴벌레가 앉아 있다
     (피클=헤라클레스 장수풍뎅이 · 제미나이=메탈리퍼 가위사슴벌레 · 그록=코카서스 장수풍뎅이 ·
      오픈라우터=두점박이사슴벌레 · 지피티=기라파 톱사슴벌레 · 클로드=무지개 사슴벌레 ·
      퍼플렉시티=네프튠 장수풍뎅이 · 뮤즈=엘라푸스 사슴벌레)
   - 자동 연결된 4명은 앞줄에 부채꼴로 전진 배치, 수동/커스텀 AI는 뒤줄에 배치
   - HTML 오버레이 홀로그래픽 명판(이름 · 종 배지 · 실시간 상태)을 매 프레임 3D→2D 투영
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
/* 딱정벌레 배치 순서 — app.js 의 AI_MEMBERS 순서와 같게 맞춘다(자동 AI 1~4번이 앞줄 왼쪽부터)
   종은 member.id 기준 BEETLE_SPECS 로 매핑되므로 순서가 바뀌어도 각 AI의 딱정벌레는 그대로다. */
const BUILTIN_IDS = ['pickle', 'gemini', 'groq', 'openrouter', 'gpt', 'claude', 'perplexity', 'muse'];

/* 그루터기 배치 슬롯 — 와이드(가로) / 컴팩트(세로·모바일)
   front = 자동 연결 AI 4명(전진 배치), back = 수동 AI 4명, custom = 커스텀 AI */
const POST_SLOTS_WIDE = {
  front: [
    { x: -6.4, z: 1.9 },
    { x: -2.35, z: 1.2 },
    { x: 2.35, z: 1.2 },
    { x: 6.4, z: 1.9 },
  ],
  back: [
    { x: -7.15, z: -2.5 },
    { x: -2.6, z: -3.15 },
    { x: 2.6, z: -3.15 },
    { x: 7.15, z: -2.5 },
  ],
  custom: [
    { x: -8.5, z: -4.0 },
    { x: -5.1, z: -4.15 },
    { x: -1.75, z: -4.0 },
    { x: 1.75, z: -4.0 },
    { x: 5.1, z: -4.15 },
    { x: 8.5, z: -4.0 },
  ],
};
const POST_SLOTS_COMPACT = {
  front: [
    { x: -2.05, z: 1.2 },
    { x: -0.7, z: 0.68 },
    { x: 0.7, z: 0.68 },
    { x: 2.05, z: 1.2 },
  ],
  back: [
    { x: -2.95, z: -1.15 },
    { x: -1.0, z: -1.62 },
    { x: 1.0, z: -1.62 },
    { x: 2.95, z: -1.15 },
  ],
  custom: [
    { x: -2.9, z: -3.5 },
    { x: 0, z: -3.95 },
    { x: 2.9, z: -3.5 },
    { x: -2.9, z: -5.6 },
    { x: 0, z: -6.0 },
    { x: 2.9, z: -5.6 },
  ],
};
const Y_AXIS = new THREE.Vector3(0, 1, 0);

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

/* --------------------------------------------------------------------------
   성능(배터리 · GPU) 상태
   - 화면 밖/탭 숨김: rAF 자체를 멈춤 → GPU 0%
   - 유휴: ~20fps, 카메라 이동·손 조작: 60fps, AI 작업 중: 30fps
   -------------------------------------------------------------------------- */
const MOBILE_MAX_WIDTH = 768; // 이 폭 이하면 모바일 레이아웃(픽셀비·별·안개를 줄인다)
const IDLE_FRAME_MS = 50; // 유휴 ≈ 20fps (60Hz 화면에서 3프레임당 1회)
const WORKING_FRAME_MS = 33; // 작업 중 ≈ 30fps (2프레임당 1회)
const INTERACTIVE_FRAME_MS = 16; // 조작·카메라 이동 ≈ 60fps (120Hz 화면에서도 60fps 상한)
const INTERACT_HOLD_MS = 1500; // 손을 뗀 뒤 이 시간은 60fps 유지(관성 회전이 부드럽게 마무리되도록)
const STAGE_VISIBLE_RATIO = 0.05; // 이 비율보다 덜 보이면 화면 밖으로 본다
let rafId = 0;
let loopPaused = true;
let lastRenderAt = 0;
let lastInteractionAt = -1e6;
let renderCount = 0;
let skippedFrames = 0;
let frameMode = 'idle';
let shadowDirty = true;
let coarsePointerQuery = null;

const posts = new Map(); // memberId -> beetle post entry (stump · beetle · label)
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
    skyTop: 0x3b6ec6,
    skyHorizon: 0x9ac4ec,
    skyBottom: 0x8fb6cc,
    glow: 0xfff4d6,
    glowStrength: 0.42,
    haze: 0xbcd8f0,
    stars: 0,
    fog: 0xb9cfe2,
    fogNear: 22,
    fogFar: 200,
    fogDensity: 0.0085,
    hemiSky: 0xdcecff,
    hemiGround: 0x5c6a52,
    hemiIntensity: 1.05,
    sun: 0xffe0ad,
    sunIntensity: 2.15,
    warm: 0xffb26b,
    warmIntensity: 0.42,
    exposure: 1.1,
    windowTint: 0xffffff,
    cityRoof: 0x8fa6b6,
    ambientHalo: 0.35,
    forestFog: 0xb4cad4,
    forestFogNear: 20,
    forestFogFar: 152,
    forestFogDensity: 0.0072,
    ridgeFar: 0xa6bfb0,
    ridgeMid: 0x5d8a70,
    treeDark: 0x1f4e36,
    forestGround: 0x2c5a41,
    mist: 0xeef5f4,
    mistOpacity: 0.075,
    firefly: 0,
    stageTint: 0xffffff,
    photoTint: 0xfff0d6,
    photoBrightness: 0.8,
    saturation: 1.06,
    waterTint: 0x8fb9cf,
    sunbeam: 0.85,
    pollen: 0.72,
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
    fogDensity: 0.014,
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
    forestFogDensity: 0.0125,
    ridgeFar: 0x815d76,
    ridgeMid: 0x47344a,
    treeDark: 0x22312a,
    forestGround: 0x20342b,
    mist: 0xd9a494,
    mistOpacity: 0.12,
    firefly: 0.35,
    stageTint: 0xffb98c,
    photoTint: 0xffb583,
    photoBrightness: 0.62,
    saturation: 1.02,
    waterTint: 0xd8996f,
    sunbeam: 0.72,
    pollen: 0.5,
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
    fogDensity: 0.016,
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
    forestFogDensity: 0.0155,
    ridgeFar: 0x16253c,
    ridgeMid: 0x0b1726,
    treeDark: 0x06110f,
    forestGround: 0x08150f,
    mist: 0x2f5668,
    mistOpacity: 0.16,
    firefly: 0.9,
    stageTint: 0x5f72ad,
    photoTint: 0x3b4a85,
    photoBrightness: 0.3,
    saturation: 0.72,
    waterTint: 0x27375a,
    sunbeam: 0,
    pollen: 0.16,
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

/* --------------------------------------------------------------------------
   요세미티 포토리얼 배경 · 실사 딱정벌레 사진 (assets/)
   - assets/yosemite-bg.jpg : Wikimedia Commons CC0 요세미티 밸리 파노라마
   - assets/beetles/{id}.png : 종별 실제 표본 사진(배경 투명 PNG)
   -------------------------------------------------------------------------- */
const ASSET_YOSEMITE = 'assets/yosemite-bg.jpg';
const ASSET_BEETLE_DIR = 'assets/beetles/';
let photoSphere = null;        // 요세미티 사진을 감은 구면 파노라마
let photoMat = null;
let photoLoaded = false;
let yosemiteTexture = null;
let sceneRootRoom = null;      // 도시뷰용 인테리어(유리방·대리석 바닥·조명) 그룹
let proceduralFallbackGroup = null; // 사진 로딩 실패 시 예전 저다각형 숲
let waterReflector = null;     // 숲속뷰 연못(머세드 강 느낌) 반사면
let waterMat = null;
const stageMats = [];          // 시간대 팔레트 틴트(stageTint)를 받는 실사 스테이지 재질
let sunbeamGroup = null;
let sunbeamMats = [];
let pollenGroup = null;
let pollenMat = null;
let pollenBase = null;
const beetlePhotoCache = new Map(); // id -> { state, texture, aspect, waiters }
let beetlePhotoLoader = null;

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
    fogDensity: source.fogDensity,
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
    stageTint: new THREE.Color(source.stageTint),
    photoTint: new THREE.Color(source.photoTint),
    photoBrightness: source.photoBrightness,
    saturation: source.saturation,
    waterTint: new THREE.Color(source.waterTint),
    sunbeam: source.sunbeam,
    pollen: source.pollen,
  };
}

const paletteColorKeys = ['skyTop', 'skyHorizon', 'skyBottom', 'glow', 'haze', 'fog', 'hemiSky', 'hemiGround', 'sun', 'warm', 'windowTint', 'cityRoof', 'ridgeFar', 'ridgeMid', 'treeDark', 'forestGround', 'mist', 'stageTint', 'photoTint', 'waterTint'];
const paletteNumberKeys = ['glowStrength', 'stars', 'fogNear', 'fogFar', 'fogDensity', 'hemiIntensity', 'sunIntensity', 'warmIntensity', 'exposure', 'ambientHalo', 'mistOpacity', 'firefly', 'photoBrightness', 'saturation', 'sunbeam', 'pollen'];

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
    if (scene.fog.isFogExp2) scene.fog.density = palette.fogDensity;
    else {
      scene.fog.near = palette.fogNear;
      scene.fog.far = palette.fogFar;
    }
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
  /* 요세미티 사진 파노라마 — 시간대 색온도에 맞춰 색을 입힌다 */
  if (photoMat && photoMat.uniforms) {
    photoMat.uniforms.tint.value.copy(palette.photoTint);
    photoMat.uniforms.brightness.value = palette.photoBrightness;
    photoMat.uniforms.saturation.value = palette.saturation;
  }
  /* 실사 스테이지(숲 바닥·바위·나무껍질·이끼·물가) 재질 틴트 — 원래 색에 시간대 색을 곱한다 */
  for (const mat of stageMats) {
    if (!mat || !mat.color) continue;
    if (!mat.userData || !mat.userData.baseColor) continue;
    mat.color.copy(mat.userData.baseColor).multiply(palette.stageTint);
  }
  if (waterMat && waterMat.uniforms && waterMat.uniforms.uTint) waterMat.uniforms.uTint.value.copy(palette.waterTint);
  /* 숲속뷰 머티리얼 색도 시간대에 맞춰 같이 바뀐다 (프로시저럴 폴백) */
  if (forestMats.ground && forestMats.ground.color) forestMats.ground.color.copy(palette.forestGround);
  if (forestMats.ridgeFar && forestMats.ridgeFar.color) forestMats.ridgeFar.color.copy(palette.ridgeFar);
  if (forestMats.ridgeMid && forestMats.ridgeMid.color) forestMats.ridgeMid.color.copy(palette.ridgeMid);
  if (forestMats.foliage && forestMats.foliage.color) forestMats.foliage.color.copy(palette.treeDark);
  if (mistMat) {
    mistMat.color.copy(palette.mist);
    mistMat.opacity = palette.mistOpacity;
  }
  if (sunbeamGroup) sunbeamGroup.visible = palette.sunbeam > 0.02;
  if (pollenMat) pollenMat.opacity = palette.pollen;
  if (pollenGroup) pollenGroup.visible = palette.pollen > 0.02;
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
      ? {
          ...base,
          fog: base.forestFog,
          fogNear: base.forestFogNear,
          fogFar: base.forestFogFar,
          fogDensity: base.forestFogDensity,
        }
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
  shadowDirty = true; // 조명이 바뀌면 그림자도 다시 계산해야 한다(켜져 있을 때만)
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
  if (sceneRootRoom) sceneRootRoom.visible = next === 'city';
  if (photoSphere) photoSphere.visible = next === 'forest' && photoLoaded;
  updateTableDisplay();
  updateBackdropPills();
  /* 안개 색·거리가 배경에 따라 달라지므로 같은 시간대 팔레트를 다시 맞춘다 */
  if (timePalette.resolved) setTimePaletteTarget(timePalette.resolved, { instant: opts.instant === true });
  shadowDirty = true;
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

  /* 숲속뷰 안개(FogExp2) — 사진 지평선 색온도와 이어지도록 팔레트가 색·밀도를 바꾼다 */
  scene.fog = new THREE.FogExp2(0x3a2c4c, 0.012);

  buildSky();
  buildStars();
  buildCity();
  buildForest();
  buildRoom();
  buildTable();
  buildPlants();
  buildAmbientLights();
  buildPhotoBackdrop();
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
  // 모바일은 별 개수를 줄여 채우기(fill-rate) 부담을 덜고, 딱정벌레·이끼 그루터기는 그대로 선명하게 둔다
  const count = isMobileViewport() ? 420 : 760;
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
   🌲 숲속뷰 — 실제 요세미티 국립공원 사진 같은 포토리얼 숲
   - 배경: assets/yosemite-bg.jpg 를 넓은 구면에 사진 비율 그대로 감은 파노라마
     (좌우는 거울 타일링으로 이어 붙여 카메라를 옆으로 돌려도 절벽이 계속된다)
   - 전경: 화강암 바위 · 이끼 그루터기 · 솔잎/이끼 숲 바닥 · 머세드 강 같은 연못(Reflector)
           · 소나무 줄기/통나무/고사리 · 골든아워 빛줄기 · 꽃가루 · 안개 · 반딧불이
   - 사진을 못 불러오면 예전 저다각형 숲(능선 + 소나무)으로 안전하게 폴백한다
   -------------------------------------------------------------------------- */
function makeCanvasTexture(canvas, srgb) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  if (srgb !== false) tex.colorSpace = THREE.SRGBColorSpace;
  if (renderer) tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

/* 숲 바닥 — 솔잎 · 이끼 · 자갈 · 마른 가지 (타일링 가능한 캔버스 알베도 + 범프) */
function makeGroundTextureSet() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d');
  const b = document.createElement('canvas');
  b.width = S;
  b.height = S;
  const gb = b.getContext('2d');
  const rnd = mulberry32(24601);
  g.fillStyle = '#3b3420';
  g.fillRect(0, 0, S, S);
  gb.fillStyle = '#808080';
  gb.fillRect(0, 0, S, S);
  const wrap = (fn) => {
    for (let ox = -1; ox <= 1; ox += 1) for (let oy = -1; oy <= 1; oy += 1) fn(ox * S, oy * S);
  };
  // 넓은 이끼/흙 얼룩
  for (let i = 0; i < 70; i += 1) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 30 + rnd() * 70;
    const mossy = rnd() < 0.55;
    const col = mossy
      ? `rgba(${52 + Math.round(rnd() * 30)},${86 + Math.round(rnd() * 34)},${30 + Math.round(rnd() * 20)},${(0.28 + rnd() * 0.3).toFixed(2)})`
      : `rgba(${92 + Math.round(rnd() * 30)},${74 + Math.round(rnd() * 24)},${44 + Math.round(rnd() * 18)},${(0.22 + rnd() * 0.24).toFixed(2)})`;
    wrap((ox, oy) => {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      gr.addColorStop(0, col);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(x + ox, y + oy, r, 0, Math.PI * 2);
      g.fill();
    });
  }
  // 솔잎 — 가늘고 긴 황갈색/적갈색 침
  g.lineCap = 'round';
  for (let i = 0; i < 3400; i += 1) {
    const x = rnd() * S;
    const y = rnd() * S;
    const a = rnd() * Math.PI;
    const len = 5 + rnd() * 12;
    const warm = rnd();
    const col =
      warm < 0.5
        ? `rgba(${176 + Math.round(rnd() * 40)},${128 + Math.round(rnd() * 34)},${62 + Math.round(rnd() * 26)},${(0.5 + rnd() * 0.35).toFixed(2)})`
        : warm < 0.8
          ? `rgba(${104 + Math.round(rnd() * 30)},${74 + Math.round(rnd() * 20)},${40 + Math.round(rnd() * 14)},${(0.45 + rnd() * 0.3).toFixed(2)})`
          : `rgba(${58 + Math.round(rnd() * 22)},${44 + Math.round(rnd() * 16)},${24 + Math.round(rnd() * 10)},${(0.4 + rnd() * 0.3).toFixed(2)})`;
    const bump = 110 + Math.floor(rnd() * 110);
    g.strokeStyle = col;
    g.lineWidth = 0.8 + rnd() * 1.1;
    gb.strokeStyle = `rgba(${bump},${bump},${bump},0.8)`;
    gb.lineWidth = 1;
    const dx2 = Math.cos(a) * len;
    const dy2 = Math.sin(a) * len;
    wrap((ox, oy) => {
      g.beginPath();
      g.moveTo(x + ox, y + oy);
      g.lineTo(x + ox + dx2, y + oy + dy2);
      g.stroke();
      gb.beginPath();
      gb.moveTo(x + ox, y + oy);
      gb.lineTo(x + ox + dx2, y + oy + dy2);
      gb.stroke();
    });
  }
  // 자갈 — 밝은 회백색 화강암 조약돌
  for (let i = 0; i < 190; i += 1) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 1.6 + rnd() * 4.2;
    const rot = rnd() * 3;
    const flat = 0.62 + rnd() * 0.3;
    const v = 132 + Math.round(rnd() * 62);
    wrap((ox, oy) => {
      g.fillStyle = `rgba(${v},${v - 6},${v - 14},0.78)`;
      g.beginPath();
      g.ellipse(x + ox, y + oy, r, r * flat, rot, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(255,255,255,0.22)';
      g.beginPath();
      g.ellipse(x + ox - r * 0.25, y + oy - r * 0.2, r * 0.4, r * 0.26, 0, 0, Math.PI * 2);
      g.fill();
      gb.fillStyle = 'rgba(210,210,210,0.6)';
      gb.beginPath();
      gb.ellipse(x + ox, y + oy, r, r * flat, rot, 0, Math.PI * 2);
      gb.fill();
    });
  }
  // 마른 가지 조각
  for (let i = 0; i < 70; i += 1) {
    const x = rnd() * S;
    const y = rnd() * S;
    const a = rnd() * Math.PI;
    const len = 14 + rnd() * 40;
    g.strokeStyle = `rgba(${64 + Math.round(rnd() * 26)},${48 + Math.round(rnd() * 20)},${28 + Math.round(rnd() * 12)},0.8)`;
    g.lineWidth = 1.4 + rnd() * 2.2;
    wrap((ox, oy) => {
      g.beginPath();
      g.moveTo(x + ox, y + oy);
      g.lineTo(x + ox + Math.cos(a) * len, y + oy + Math.sin(a) * len);
      g.stroke();
    });
  }
  return { map: makeCanvasTexture(c, true), bumpMap: makeCanvasTexture(b, false) };
}

/* 화강암 — 요세미티 특유의 밝은 회백색 화강암 + 광물 입자 + 균열 + 이끼 */
function makeGraniteTextureSet() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d');
  const b = document.createElement('canvas');
  b.width = S;
  b.height = S;
  const gb = b.getContext('2d');
  const rnd = mulberry32(9090);
  g.fillStyle = '#b7b2a6';
  g.fillRect(0, 0, S, S);
  gb.fillStyle = '#8a8a8a';
  gb.fillRect(0, 0, S, S);
  const wrap = (fn) => {
    for (let ox = -1; ox <= 1; ox += 1) for (let oy = -1; oy <= 1; oy += 1) fn(ox * S, oy * S);
  };
  for (let i = 0; i < 90; i += 1) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 24 + rnd() * 70;
    const tone = rnd();
    const col =
      tone < 0.4
        ? `rgba(226,222,212,${(0.12 + rnd() * 0.18).toFixed(2)})`
        : tone < 0.75
          ? `rgba(${140 + Math.round(rnd() * 30)},${136 + Math.round(rnd() * 28)},${128 + Math.round(rnd() * 24)},${(0.1 + rnd() * 0.16).toFixed(2)})`
          : `rgba(${118 + Math.round(rnd() * 26)},${112 + Math.round(rnd() * 22)},${96 + Math.round(rnd() * 18)},${(0.1 + rnd() * 0.14).toFixed(2)})`;
    wrap((ox, oy) => {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      gr.addColorStop(0, col);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(x + ox, y + oy, r, 0, Math.PI * 2);
      g.fill();
    });
  }
  // 광물 입자 (장석·흑운모 점)
  for (let i = 0; i < 5200; i += 1) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 0.5 + rnd() * 1.3;
    const dark = rnd() < 0.55;
    g.fillStyle = dark
      ? `rgba(${52 + Math.round(rnd() * 30)},${50 + Math.round(rnd() * 26)},${46 + Math.round(rnd() * 22)},${(0.35 + rnd() * 0.4).toFixed(2)})`
      : `rgba(${228 + Math.round(rnd() * 20)},${226 + Math.round(rnd() * 20)},${216 + Math.round(rnd() * 20)},${(0.35 + rnd() * 0.4).toFixed(2)})`;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    gb.fillStyle = dark ? 'rgba(60,60,60,0.4)' : 'rgba(220,220,220,0.35)';
    gb.beginPath();
    gb.arc(x, y, r * 1.3, 0, Math.PI * 2);
    gb.fill();
  }
  // 균열
  g.lineCap = 'round';
  for (let i = 0; i < 26; i += 1) {
    const sx = rnd() * S;
    const sy = rnd() * S;
    const segs = [];
    let x = sx;
    let y = sy;
    let a = rnd() * Math.PI * 2;
    segs.push([x, y]);
    for (let k = 0; k < 5; k += 1) {
      a += (rnd() - 0.5) * 1.1;
      const l = 14 + rnd() * 30;
      x += Math.cos(a) * l;
      y += Math.sin(a) * l;
      segs.push([x, y]);
    }
    g.strokeStyle = `rgba(${60 + Math.round(rnd() * 24)},${58 + Math.round(rnd() * 20)},${52 + Math.round(rnd() * 16)},${(0.28 + rnd() * 0.25).toFixed(2)})`;
    g.lineWidth = 0.8 + rnd() * 1.4;
    wrap((ox, oy) => {
      g.beginPath();
      g.moveTo(segs[0][0] + ox, segs[0][1] + oy);
      for (let k = 1; k < segs.length; k += 1) g.lineTo(segs[k][0] + ox, segs[k][1] + oy);
      g.stroke();
    });
  }
  // 이끼 얼룩
  for (let i = 0; i < 26; i += 1) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 10 + rnd() * 34;
    const col = `rgba(${104 + Math.round(rnd() * 30)},${124 + Math.round(rnd() * 30)},${54 + Math.round(rnd() * 20)},${(0.4 + rnd() * 0.3).toFixed(2)})`;
    wrap((ox, oy) => {
      const gr = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, r);
      gr.addColorStop(0, col);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.arc(x + ox, y + oy, r, 0, Math.PI * 2);
      g.fill();
    });
  }
  return { map: makeCanvasTexture(c, true), bumpMap: makeCanvasTexture(b, false) };
}

/* 소나무 껍질 — 세로로 갈라진 두꺼운 판 + 깊은 골 + 이끼·지의류 */
function makePineBarkTexture() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d');
  const b = document.createElement('canvas');
  b.width = S;
  b.height = S;
  const gb = b.getContext('2d');
  const rnd = mulberry32(5150);
  g.fillStyle = '#5a4531';
  g.fillRect(0, 0, S, S);
  gb.fillStyle = '#7a7a7a';
  gb.fillRect(0, 0, S, S);
  for (let i = 0; i < 170; i += 1) {
    const x = rnd() * S;
    const y = rnd() * S;
    const w = 6 + rnd() * 22;
    const h = 26 + rnd() * 70;
    const tone = 0.72 + rnd() * 0.5;
    g.fillStyle = `rgba(${Math.round(98 * tone)},${Math.round(74 * tone)},${Math.round(50 * tone)},${(0.55 + rnd() * 0.3).toFixed(2)})`;
    g.beginPath();
    g.ellipse(x, y, w * 0.5, h * 0.5, (rnd() - 0.5) * 0.3, 0, Math.PI * 2);
    g.fill();
    const bv = 150 + Math.floor(rnd() * 70);
    gb.fillStyle = `rgba(${bv},${bv},${bv},0.65)`;
    gb.beginPath();
    gb.ellipse(x, y, w * 0.5, h * 0.5, (rnd() - 0.5) * 0.3, 0, Math.PI * 2);
    gb.fill();
  }
  for (let i = 0; i < 64; i += 1) {
    const sx = rnd() * S;
    const pts = [[sx, 0]];
    let px = sx;
    let y = 0;
    while (y < S) {
      y += 12 + rnd() * 22;
      px += (rnd() - 0.5) * 12;
      pts.push([px, y]);
    }
    g.strokeStyle = `rgba(30,20,12,${(0.35 + rnd() * 0.3).toFixed(2)})`;
    g.lineWidth = 1.5 + rnd() * 3;
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < pts.length; k += 1) g.lineTo(pts[k][0], pts[k][1]);
    g.stroke();
    gb.strokeStyle = 'rgba(24,24,24,0.85)';
    gb.lineWidth = 3;
    gb.beginPath();
    gb.moveTo(pts[0][0], pts[0][1]);
    for (let k = 1; k < pts.length; k += 1) gb.lineTo(pts[k][0], pts[k][1]);
    gb.stroke();
  }
  for (let i = 0; i < 22; i += 1) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 12 + rnd() * 30;
    const col = `rgba(${112 + Math.round(rnd() * 24)},${132 + Math.round(rnd() * 24)},${70 + Math.round(rnd() * 18)},${(0.35 + rnd() * 0.3).toFixed(2)})`;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, col);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  const map = makeCanvasTexture(c, true);
  const bumpMap = makeCanvasTexture(b, false);
  map.repeat.set(2, 4);
  bumpMap.repeat.set(2, 4);
  return { map, bumpMap };
}

/* 물가 자갈·모래 */
function makePebbleTexture() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = S;
  const g = c.getContext('2d');
  const rnd = mulberry32(3131);
  g.fillStyle = '#8f8574';
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 60; i += 1) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 30 + rnd() * 60;
    const col = `rgba(${120 + Math.round(rnd() * 40)},${112 + Math.round(rnd() * 36)},${96 + Math.round(rnd() * 30)},0.4)`;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, col);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  for (let i = 0; i < 520; i += 1) {
    const x = rnd() * S;
    const y = rnd() * S;
    const r = 3 + rnd() * 11;
    const rot = rnd() * 3;
    const flat = 0.55 + rnd() * 0.35;
    const v = 118 + Math.round(rnd() * 96);
    g.fillStyle = `rgba(${v},${v - 5},${v - 16},0.92)`;
    g.beginPath();
    g.ellipse(x, y, r, r * flat, rot, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.18)';
    g.beginPath();
    g.ellipse(x - r * 0.22, y - r * 0.2, r * 0.42, r * 0.24, rot, 0, Math.PI * 2);
    g.fill();
  }
  return makeCanvasTexture(c, true);
}

/* 고사리 잎 — 투명 배경 캔버스 (alphaTest 로 잘라 쓴다) */
function makeFernTexture() {
  const W = 256;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const rnd = mulberry32(7272);
  const cx = W / 2;
  g.strokeStyle = '#3e6628';
  g.lineWidth = 4;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(cx, H - 4);
  g.quadraticCurveTo(cx - 8, H * 0.5, cx + 3, 12);
  g.stroke();
  for (let i = 0; i < 28; i += 1) {
    const t = 0.05 + (i / 28) * 0.93;
    const y = H - 8 - t * (H - 22);
    const x = cx - Math.sin(t * 2.0) * 7 + t * 3;
    const len = (1 - t * 0.86) * 92 + 6;
    const pitch = 0.28 + t * 0.42;
    for (const side of [-1, 1]) {
      const dx = side * len * Math.cos(pitch);
      const dy = -len * Math.sin(pitch) * 1.05;
      const gr = 96 + Math.round(rnd() * 42) + Math.round(t * 30);
      g.fillStyle = `rgb(${38 + Math.round(rnd() * 24)},${gr},${32 + Math.round(rnd() * 22)})`;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(x + dx * 0.5, y + dy * 0.5 - 5, x + dx, y + dy);
      g.quadraticCurveTo(x + dx * 0.5, y + dy * 0.5 + 5, x, y);
      g.fill();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/* 숲속 틈새 빛줄기 — 위에서 아래로 부드럽게 사라지는 빛결 */
function makeSunbeamTexture() {
  const W = 128;
  const H = 256;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d');
  const img = g.createImageData(W, H);
  for (let y = 0; y < H; y += 1) {
    const v = y / (H - 1);
    const vFade = Math.pow(Math.max(0, 1 - v), 1.5) * Math.min(1, v * 14);
    for (let x = 0; x < W; x += 1) {
      const u = x / (W - 1);
      const uFade = Math.pow(Math.sin(Math.PI * u), 2.1);
      const a = Math.min(255, Math.round(255 * vFade * uFade * 0.9));
      const idx = (y * W + x) * 4;
      img.data[idx] = 255;
      img.data[idx + 1] = 238;
      img.data[idx + 2] = 196;
      img.data[idx + 3] = a;
    }
  }
  g.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/* 딱정벌레 접촉 그림자(AO 원형) */
let contactShadowTex = null;
function getContactShadowTexture() {
  if (contactShadowTex) return contactShadowTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 2, 64, 64, 62);
  gr.addColorStop(0, 'rgba(0,0,0,0.72)');
  gr.addColorStop(0.45, 'rgba(0,0,0,0.5)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, 128, 128);
  contactShadowTex = new THREE.CanvasTexture(c);
  return contactShadowTex;
}

/* 요세미티 사진 파노라마 — 넓은 구면(BackSide)에 사진 비율 그대로 감는다 */
function buildPhotoBackdrop() {
  const SPAN = THREE.MathUtils.degToRad(90); // 사진이 차지하는 방위각 (데스크톱 시야의 약 70% 를 한 장의 풍경이 채운다)
  const PHOTO_ASPECT = 3840 / 2387; // assets/yosemite-bg.jpg 비율
  const VSPAN = SPAN / PHOTO_ASPECT; // 등장각 폭 (약 87°)
  const HORIZON_EL = THREE.MathUtils.degToRad(-3.0); // 사진 지평선 위치(수평선 살짝 아래)
  const eBottom = HORIZON_EL - VSPAN * 0.48;
  const eTop = eBottom + VSPAN;
  const geo = new THREE.SphereGeometry(198, 72, 48);
  photoMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthWrite: true,
    fog: false,
    uniforms: {
      map: { value: null },
      hasMap: { value: 0 },
      tint: { value: new THREE.Color(0xffffff) },
      brightness: { value: 1.0 },
      saturation: { value: 1.0 },
      span: { value: SPAN },
      eBottom: { value: eBottom },
      eTop: { value: eTop },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      uniform sampler2D map;
      uniform float hasMap;
      uniform vec3 tint;
      uniform float brightness;
      uniform float saturation;
      uniform float span;
      uniform float eBottom;
      uniform float eTop;
      void main() {
        if (hasMap < 0.5) discard;
        vec3 d = normalize(vDir);
        float az = atan(d.x, -d.z);
        float el = asin(clamp(d.y, -1.0, 1.0));
        float t = mod(az + span * 0.5, span * 2.0);
        t = t > span ? span * 2.0 - t : t; // 좌우 거울 타일링
        float u = clamp(t / span, 0.001, 0.999);
        float v = (el - eBottom) / (eTop - eBottom);
        float alpha = smoothstep(-0.03, 0.10, v) * smoothstep(1.03, 0.78, v);
        if (alpha < 0.015) discard;
        vec3 tex = texture2D(map, vec2(u, clamp(v, 0.0, 1.0))).rgb;
        float l = dot(tex, vec3(0.299, 0.587, 0.114));
        tex = mix(vec3(l), tex, saturation);
        gl_FragColor = vec4(tex * tint * brightness, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const sphere = new THREE.Mesh(geo, photoMat);
  sphere.name = 'yosemite-panorama';
  sphere.frustumCulled = false;
  sphere.renderOrder = -9;
  sphere.visible = false;
  scene.add(sphere);
  photoSphere = sphere;

  const loader = new THREE.TextureLoader();
  loader.load(
    ASSET_YOSEMITE,
    (tex) => {
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;
      yosemiteTexture = tex;
      photoMat.uniforms.map.value = tex;
      photoMat.uniforms.hasMap.value = 1;
      photoLoaded = true;
      photoSphere.visible = backdrop.mode === 'forest';
      if (timePalette.current) applyTimePalette(timePalette.current);
    },
    undefined,
    () => {
      photoLoaded = false;
      if (photoSphere) photoSphere.visible = false;
      enableProceduralForestFallback();
    },
  );
}

/* --------------------------------------------------------------------------
   포토리얼 숲속뷰 조립
   -------------------------------------------------------------------------- */
function buildForest() {
  const forest = new THREE.Group();
  forest.name = 'forest';
  const rnd = mulberry32(20261218);

  buildForestGround(forest);
  buildForestWater(forest, rnd);
  buildForestRocks(forest, rnd);
  buildForestFlora(forest, rnd);
  buildForestAtmosphere(forest, rnd);

  forest.visible = backdrop.mode === 'forest';
  scene.add(forest);
  forestGroup = forest;
}

function buildForestGround(forest) {
  const tex = makeGroundTextureSet();
  const mat = new THREE.MeshStandardMaterial({
    map: tex.map,
    bumpMap: tex.bumpMap,
    bumpScale: 0.09,
    roughness: 0.96,
    metalness: 0.0,
  });
  registerStageMat(mat);
  const geo = new THREE.CircleGeometry(150, 72);
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) * 70, uv.getY(i) * 70);
  uv.needsUpdate = true;
  const ground = new THREE.Mesh(geo, mat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(0, -0.02, 0);
  ground.receiveShadow = true;
  forest.add(ground);
}

/* 숲속뷰 연못(머세드 강 느낌)의 자리 — 물가 고사리·조약돌도 같은 값을 쓴다 */
const POND = { cz: 3.6, rx: 11.0, rz: 1.38 };

function buildForestWater(forest, rnd) {
  const cx = 0;
  const { cz, rx, rz } = POND;
  // 자갈·모래 물가 둔덕
  const shoreMat = new THREE.MeshStandardMaterial({ map: makePebbleTexture(), roughness: 0.92, metalness: 0 });
  registerStageMat(shoreMat);
  const shoreGeo = new THREE.CircleGeometry(1, 56);
  const uvs = shoreGeo.attributes.uv;
  for (let i = 0; i < uvs.count; i += 1) uvs.setXY(i, uvs.getX(i) * 12, uvs.getY(i) * 4);
  uvs.needsUpdate = true;
  const shore = new THREE.Mesh(shoreGeo, shoreMat);
  shore.rotation.x = -Math.PI / 2;
  shore.scale.set(rx + 0.7, rz + 0.62, 1);
  shore.position.set(cx, -0.045, cz);
  shore.receiveShadow = true;
  forest.add(shore);

  // 맑은 물결 반사면 (Reflector) — 하늘과 엘 캐피탄이 은은하게 비친다
  try {
    const water = new Reflector(new THREE.CircleGeometry(1, 72), {
      clipBias: 0.003,
      textureWidth: 1024,
      textureHeight: 512,
      color: 0xffffff,
      multisample: isMobileViewport() ? 0 : 2,
    });
    water.rotation.x = -Math.PI / 2;
    water.scale.set(rx, rz, 1);
    water.position.set(cx, 0.014, cz);
    water.renderOrder = 1;
    patchWaterShader(water);
    forest.add(water);
    waterReflector = water;
  } catch (err) {
    waterReflector = null;
    waterMat = null;
  }
  if (!waterReflector) {
    const fallbackMat = new THREE.MeshStandardMaterial({
      color: 0x6f9fb8,
      roughness: 0.08,
      metalness: 0.5,
      transparent: true,
      opacity: 0.82,
    });
    registerStageMat(fallbackMat);
    const fallback = new THREE.Mesh(new THREE.CircleGeometry(1, 64), fallbackMat);
    fallback.rotation.x = -Math.PI / 2;
    fallback.scale.set(rx, rz, 1);
    fallback.position.set(cx, 0.014, cz);
    forest.add(fallback);
  }
}

/* Reflector 셰이더를 잔물결 · 물빛 · 부드러운 물가 페이드가 있는 버전으로 바꿔 끼운다 */
function patchWaterShader(water) {
  const mat = water.material;
  mat.uniforms.uTime = { value: 0 };
  mat.uniforms.uTint = { value: new THREE.Color(0x8fb9cf) };
  mat.uniforms.uStrength = { value: 0.8 };
  mat.transparent = true;
  mat.depthWrite = false;
  mat.vertexShader = `
    uniform mat4 textureMatrix;
    varying vec4 vUv;
    varying vec2 vLocal;
    void main() {
      vLocal = position.xy;
      vUv = textureMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `;
  mat.fragmentShader = `
    uniform vec3 uTint;
    uniform float uTime;
    uniform float uStrength;
    uniform sampler2D tDiffuse;
    varying vec4 vUv;
    varying vec2 vLocal;
    void main() {
      vec2 uv = vUv.xy / vUv.w;
      float r1 = sin(uv.y * 210.0 + uTime * 1.1) + sin((uv.x + uv.y) * 130.0 - uTime * 0.8);
      float r2 = cos(uv.x * 190.0 - uTime * 1.3) + sin((uv.x - uv.y) * 90.0 + uTime * 0.6);
      uv += vec2(r1, r2) * 0.0008;
      vec3 refl = texture2D(tDiffuse, uv).rgb;
      float sp = pow(max(0.0, sin(uv.x * 420.0 + uTime * 0.9) * sin(uv.y * 360.0 - uTime * 1.2)), 18.0);
      vec3 col = mix(uTint * 0.55, refl, uStrength) + vec3(1.0, 0.96, 0.86) * sp * 0.16;
      float edge = length(vLocal);
      float alpha = smoothstep(1.0, 0.84, edge);
      gl_FragColor = vec4(col, alpha * 0.97);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `;
  mat.needsUpdate = true;
  waterMat = mat;
}

/* 화강암 바위 지오메트리 — 정점을 울퉁불퉁하게 옮겨 깎아지른 느낌 */
function makeRockGeometry(seed, detail) {
  const seg = detail >= 3 ? 34 : 24;
  const geo = new THREE.SphereGeometry(1, seg, Math.round(seg * 0.7));
  const pos = geo.attributes.position;
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 1) {
    v.fromBufferAttribute(pos, i);
    const n =
      1 +
      Math.sin(v.x * 2.3 + seed) * 0.16 +
      Math.sin(v.y * 3.1 + seed * 1.7) * 0.13 +
      Math.sin(v.z * 2.7 + seed * 0.6) * 0.15 +
      Math.sin((v.x + v.z) * 5.3 + seed * 2.1) * 0.06;
    v.multiplyScalar(n);
    if (v.y < -0.5) v.y = -0.5 + (v.y + 0.5) * 0.22;
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  return geo;
}

function buildForestRocks(forest, rnd) {
  const tex = makeGraniteTextureSet();
  const mat = new THREE.MeshStandardMaterial({
    map: tex.map,
    bumpMap: tex.bumpMap,
    bumpScale: 0.07,
    roughness: 0.88,
    metalness: 0.02,
  });
  registerStageMat(mat);
  const geos = [makeRockGeometry(1.3, 3), makeRockGeometry(4.1, 3), makeRockGeometry(8.7, 2)];
  const specs = [
    // [x, y, z, sx, sy, sz, geoIndex]
    [-11.6, 0.5, 2.6, 2.8, 1.9, 2.4, 0],
    [11.9, 0.55, 2.8, 3.0, 2.0, 2.6, 1],
    [-10.4, 0.25, -5.9, 1.5, 1.05, 1.3, 2],
    [10.6, 0.3, -6.1, 1.7, 1.15, 1.5, 0],
    [-5.2, 0.2, -6.9, 1.25, 0.85, 1.1, 1],
    [5.4, 0.22, -7.1, 1.35, 0.9, 1.2, 2],
    [12.9, 0.4, -2.4, 2.1, 1.45, 1.9, 1],
    [-12.8, 0.35, -2.6, 2.0, 1.35, 1.8, 0],
    [-8.6, 0.1, 2.24, 0.42, 0.3, 0.36, 2],
    [8.7, 0.12, 2.28, 0.5, 0.34, 0.42, 2],
    [-10.3, 0.1, 2.7, 0.36, 0.26, 0.32, 2],
    [10.4, 0.1, 2.65, 0.4, 0.28, 0.34, 2],
    [1.3, 0.08, 2.2, 0.3, 0.2, 0.26, 2],
    [-1.2, 0.08, 2.25, 0.26, 0.18, 0.22, 2],
    [10.8, 0.14, 3.8, 0.55, 0.38, 0.48, 2],
    [-10.9, 0.12, 3.7, 0.5, 0.36, 0.45, 2],
  ];
  const list = isMobileViewport() ? specs.slice(0, 9) : specs;
  for (let i = 0; i < list.length; i += 1) {
    const [x, y, z, sx, sy, sz, gi] = list[i];
    const mesh = new THREE.Mesh(geos[gi], mat);
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    mesh.rotation.set((rnd() - 0.5) * 0.2, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.2);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    forest.add(mesh);
  }
}

function buildForestFlora(forest, rnd) {
  // 1) 소나무 줄기 — 껍질 텍스처의 굵은 기둥이 화면 가장자리와 뒤쪽을 받쳐 준다
  const bark = makePineBarkTexture();
  const barkMat = new THREE.MeshStandardMaterial({
    map: bark.map,
    bumpMap: bark.bumpMap,
    bumpScale: 0.08,
    roughness: 0.95,
    metalness: 0,
  });
  registerStageMat(barkMat);
  const trunkGeo = new THREE.CylinderGeometry(0.72, 1.0, 1, 14, 6, false);
  const tp = trunkGeo.attributes.position;
  for (let i = 0; i < tp.count; i += 1) {
    const ty = tp.getY(i);
    const wob = 1 + Math.sin(ty * 7.0) * 0.035 + Math.sin(ty * 15.0 + 1.3) * 0.02;
    tp.setX(i, tp.getX(i) * wob);
    tp.setZ(i, tp.getZ(i) * wob);
  }
  trunkGeo.computeVertexNormals();
  let trunkSpecs = [
    { x: -14.3, z: 1.0, r: 0.62, h: 30 },
    { x: 14.5, z: 0.2, r: 0.68, h: 30 },
    { x: -9.4, z: -7.7, r: 0.5, h: 26 },
    { x: 9.0, z: -8.1, r: 0.55, h: 28 },
    { x: -3.4, z: -8.9, r: 0.42, h: 24 },
    { x: 2.6, z: -9.2, r: 0.45, h: 26 },
    { x: 13.4, z: -4.8, r: 0.48, h: 26 },
    { x: -13.2, z: -5.0, r: 0.45, h: 26 },
    { x: -16.6, z: 5.2, r: 0.5, h: 26 },
    { x: 16.8, z: 4.8, r: 0.52, h: 26 },
  ];
  if (isMobileViewport()) trunkSpecs = trunkSpecs.slice(0, 7);
  for (const sp of trunkSpecs) {
    const m = new THREE.Mesh(trunkGeo, barkMat);
    m.position.set(sp.x, sp.h / 2 - 0.15, sp.z);
    m.scale.set(sp.r, sp.h, sp.r);
    m.rotation.y = rnd() * Math.PI * 2;
    m.rotation.z = (rnd() - 0.5) * 0.03;
    m.castShadow = true;
    m.receiveShadow = true;
    forest.add(m);
  }

  // 2) 쓰러진 통나무
  const logGeo = new THREE.CylinderGeometry(0.3, 0.37, 4.8, 12, 4);
  const logSpecs = [
    { x: -11.9, y: 0.28, z: -3.6, ry: 0.5, rz: Math.PI / 2 - 0.08 },
    { x: 11.6, y: 0.26, z: -4.0, ry: -0.42, rz: Math.PI / 2 + 0.06 },
    { x: 0.9, y: 0.2, z: -9.4, ry: 0.15, rz: Math.PI / 2 },
  ];
  for (let i = 0; i < (isMobileViewport() ? 2 : logSpecs.length); i += 1) {
    const sp = logSpecs[i];
    const m = new THREE.Mesh(logGeo, barkMat);
    m.position.set(sp.x, sp.y, sp.z);
    m.rotation.set(0, sp.ry, sp.rz);
    m.castShadow = true;
    m.receiveShadow = true;
    forest.add(m);
  }

  // 3) 고사리 · 풀숲 — 물가와 바위 옆, 뒤쪽 경계에 인스턴스로 밀도 있게
  const fernTex = makeFernTexture();
  const fernMat = new THREE.MeshStandardMaterial({
    map: fernTex,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
    roughness: 0.86,
    metalness: 0,
  });
  registerStageMat(fernMat);
  const frondGeo = new THREE.PlaneGeometry(1, 1);
  frondGeo.translate(0, 0.5, 0);
  const fernCount = isMobileViewport() ? 50 : 92;
  const inst = new THREE.InstancedMesh(frondGeo, fernMat, fernCount);
  inst.frustumCulled = false;
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  let placed = 0;
  let guard = 0;
  while (placed < fernCount && guard < fernCount * 14) {
    guard += 1;
    let x;
    let z;
    const pick = rnd();
    if (pick < 0.42) {
      const ang = rnd() * Math.PI * 2;
      const k = 1.04 + rnd() * 0.2;
      x = Math.cos(ang) * (POND.rx + 1.1) * k * 0.94;
      z = POND.cz + Math.sin(ang) * POND.rz * k;
      if (z < 2.45) continue;
    } else if (pick < 0.72) {
      x = (rnd() - 0.5) * 30;
      z = -4.8 - rnd() * 5.2;
      if (Math.abs(x) < 4.6 && z > -7.2) continue;
    } else {
      x = (rnd() < 0.5 ? -1 : 1) * (9.4 + rnd() * 6.2);
      z = -4.5 + rnd() * 9.6;
    }
    if (Math.abs(x) < 2.6 && z > -1.6 && z < 3.7) continue;
    const s = 0.55 + rnd() * 0.8;
    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
    dummy.scale.set(s * (0.65 + rnd() * 0.5), s, 1);
    dummy.updateMatrix();
    inst.setMatrixAt(placed, dummy.matrix);
    const v = 0.82 + rnd() * 0.4;
    col.setRGB(v * (0.9 + rnd() * 0.2), v, v * (0.85 + rnd() * 0.2));
    inst.setColorAt(placed, col);
    placed += 1;
  }
  dummy.position.set(0, -60, 0);
  dummy.scale.set(0, 0, 0);
  dummy.rotation.set(0, 0, 0);
  dummy.updateMatrix();
  for (let i = placed; i < fernCount; i += 1) inst.setMatrixAt(i, dummy.matrix);
  inst.instanceMatrix.needsUpdate = true;
  if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
  forest.add(inst);
}

function buildForestAtmosphere(forest, rnd) {
  // 1) 숲속 틈새 빛줄기 (Volumetric Sunbeams) — 골든아워에만
  const beamTex = makeSunbeamTexture();
  sunbeamGroup = new THREE.Group();
  sunbeamGroup.name = 'forest-sunbeams';
  sunbeamMats = [];
  const beamSpecs = [
    { x: -9.5, y: 6.4, z: -5.6, w: 4.2, h: 19, rz: -0.5, ry: 0.12 },
    { x: -4.6, y: 6.9, z: -4.4, w: 3.6, h: 20, rz: -0.52, ry: 0.08 },
    { x: 0.6, y: 7.2, z: -5.2, w: 4.6, h: 21, rz: -0.5, ry: 0.02 },
    { x: 5.2, y: 6.8, z: -4.8, w: 3.4, h: 20, rz: -0.48, ry: -0.06 },
    { x: 9.6, y: 6.3, z: -5.8, w: 4.0, h: 19, rz: -0.46, ry: -0.12 },
  ];
  const list = isMobileViewport() ? [beamSpecs[0], beamSpecs[2], beamSpecs[4]] : beamSpecs;
  for (let i = 0; i < list.length; i += 1) {
    const sp = list[i];
    const mat = new THREE.MeshBasicMaterial({
      map: beamTex,
      color: 0xfff0c4,
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: false,
      toneMapped: false,
    });
    mat.userData.base = 0.88 + (i % 2) * 0.14;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(sp.w, sp.h), mat);
    mesh.position.set(sp.x, sp.y, sp.z);
    mesh.rotation.set(0, sp.ry, sp.rz);
    mesh.renderOrder = 3;
    sunbeamGroup.add(mesh);
    sunbeamMats.push(mat);
  }
  forest.add(sunbeamGroup);

  // 2) 공기 중 부유하는 미세 꽃가루 · 먼지 입자
  const count = isMobileViewport() ? 70 : 170;
  const positions = new Float32Array(count * 3);
  const phase = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = (rnd() - 0.5) * 26;
    positions[i * 3 + 1] = 0.5 + rnd() * 6.2;
    positions[i * 3 + 2] = -6.5 + rnd() * 14;
    phase[i] = rnd() * Math.PI * 2;
  }
  const pGeo = new THREE.BufferGeometry();
  pGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  pollenMat = new THREE.PointsMaterial({
    map: glowTex,
    color: 0xffe7b0,
    size: 0.22,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    sizeAttenuation: true,
    fog: false,
    toneMapped: false,
  });
  pollenGroup = new THREE.Points(pGeo, pollenMat);
  pollenGroup.name = 'forest-pollen';
  pollenGroup.frustumCulled = false;
  forest.add(pollenGroup);
  pollenBase = { positions, phase, count };

  // 3) 숲 안개 — 지면과 사진 지평선 사이를 부드럽게 이어 주는 낮은 띠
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
  for (let i = 0; i < 11; i += 1) {
    const angle = -Math.PI / 2 + (rnd() - 0.5) * 2.3;
    const radius = 20 + rnd() * 20;
    const sprite = new THREE.Sprite(mistMat);
    sprite.position.set(Math.cos(angle) * radius, 0.55 + rnd() * 1.1, Math.sin(angle) * radius);
    const w = 18 + rnd() * 18;
    sprite.scale.set(w, w * (0.16 + rnd() * 0.1), 1);
    sprite.renderOrder = 2;
    mistGroup.add(sprite);
  }
  forest.add(mistGroup);

  // 4) 반딧불이 — 노을·야경에만 은은하게
  const flyCount = isCompact ? 90 : 150;
  const flyPos = new Float32Array(flyCount * 3);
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
    flyPos[flyPlaced * 3] = x;
    flyPos[flyPlaced * 3 + 1] = 1.2 + rnd() * 5.8;
    flyPos[flyPlaced * 3 + 2] = z;
    phases[flyPlaced] = rnd() * Math.PI * 2;
    flyPlaced += 1;
  }
  for (let i = flyPlaced; i < flyCount; i += 1) flyPos[i * 3 + 1] = -260;
  const flyGeo = new THREE.BufferGeometry();
  flyGeo.setAttribute('position', new THREE.BufferAttribute(flyPos, 3));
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
  fireflyBase = { positions: flyPos, phase: phases, count: flyPlaced };
}

/* 시간대 틴트(stageTint)를 받을 재질 등록 — 원래 색을 기억해 두고 곱해서 바꾼다 */
function registerStageMat(mat) {
  if (!mat) return mat;
  if (mat.color && (!mat.userData || !mat.userData.baseColor)) {
    mat.userData = mat.userData || {};
    mat.userData.baseColor = mat.color.clone();
  }
  if (stageMats.indexOf(mat) < 0) stageMats.push(mat);
  return mat;
}

/* 사진 로딩 실패 시: 예전 저다각형 숲(능선 + 원뿔 소나무)으로 안전하게 폴백 */
function enableProceduralForestFallback() {
  if (proceduralFallbackGroup || !forestGroup) return;
  const forest = new THREE.Group();
  forest.name = 'procedural-fallback-forest';
  const rnd = mulberry32(20261217);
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

  const treeCount = isCompact ? 260 : 440;
  const foliageMat = new THREE.MeshLambertMaterial({ color: 0x1f4e36, fog: true });
  const trunkMat = new THREE.MeshLambertMaterial({ color: 0x2c2118, fog: true });
  forestMats.foliage = foliageMat;
  forestMats.trunk = trunkMat;
  const tiers = [0, 1, 2].map(() => {
    const mesh = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 7, 1), foliageMat, treeCount);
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
  dummy.position.set(0, -50, 0);
  dummy.scale.set(0, 0, 0);
  dummy.rotation.set(0, 0, 0);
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
  forestGroup.add(forest);
  proceduralFallbackGroup = forest;
  if (timePalette.current) applyTimePalette(timePalette.current);
}

function buildRoom() {
  /* 도시뷰용 인테리어(유리 커튼월 · 대리석 바닥 · 스탠드 조명) — 숲속뷰에서는 숨긴다 */
  const room = new THREE.Group();
  room.name = 'interior-room';
  scene.add(room);
  sceneRootRoom = room;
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
  room.add(slab);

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
      room.add(reflector);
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
    room.add(gloss);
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
  room.add(overlay);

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
  room.add(backTrim);
  for (const side of [-1, 1]) {
    const sideTrim = new THREE.Mesh(new THREE.BoxGeometry(0.1, trimH, floorDepth + 0.1), goldMat);
    sideTrim.position.set(side * halfW, 0.03, floorMidZ);
    room.add(sideTrim);
  }
  const frontTrim = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.1, trimH, 0.1), goldMat);
  frontTrim.position.set(0, 0.028, frontZ);
  room.add(frontTrim);
  const apronTrim = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.1, trimH, 0.1), goldMat);
  apronTrim.position.set(0, 0.026, floorFront - 0.05);
  room.add(apronTrim);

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
  room.add(backGlass);
  for (const side of [-1, 1]) {
    const sideGlass = new THREE.Mesh(new THREE.PlaneGeometry(depth, glassH), glassMat);
    sideGlass.rotation.y = Math.PI / 2;
    sideGlass.position.set(side * halfW, glassH / 2, midZ);
    sideGlass.renderOrder = 4;
    room.add(sideGlass);
  }

  // 창틀(멀리언) — 뒤
  const mullionGeoBack = new THREE.BoxGeometry(0.085, glassH, 0.085);
  const mullionXs = [-11, -8.25, -5.5, -2.75, 0, 2.75, 5.5, 8.25, 11];
  for (const x of mullionXs) {
    const bar = new THREE.Mesh(mullionGeoBack, darkMetal);
    bar.position.set(x, glassH / 2, backZ);
    room.add(bar);
  }
  // 창틀 — 좌우
  const mullionGeoZ = new THREE.BoxGeometry(0.085, glassH, 0.085);
  const mullionZs = [-6.8, -4.1, -1.35, 1.35, 4.1, 6.8];
  for (const side of [-1, 1]) {
    for (const z of mullionZs) {
      const bar = new THREE.Mesh(mullionGeoZ, darkMetal);
      bar.position.set(side * halfW, glassH / 2, z);
      room.add(bar);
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
  room.add(topBack);
  for (const side of [-1, 1]) {
    const topSide = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.13, depth + 0.2), topRailMat);
    topSide.position.set(side * halfW, glassH + 0.02, midZ);
    room.add(topSide);
    // 모서리 기둥
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.24, glassH + 0.1, 0.24), darkMetal);
    col.position.set(side * halfW, glassH / 2, backZ);
    room.add(col);
    const colCap = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 0.3), topRailMat);
    colCap.position.set(side * halfW, glassH + 0.08, backZ);
    room.add(colCap);
  }
  // 하단 실 (창대)
  const sillMat = darkMetal;
  const sillBack = new THREE.Mesh(new THREE.BoxGeometry(halfW * 2 + 0.2, 0.1, 0.16), sillMat);
  sillBack.position.set(0, 0.06, backZ);
  room.add(sillBack);
  for (const side of [-1, 1]) {
    const sillSide = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, depth + 0.2), sillMat);
    sillSide.position.set(side * halfW, 0.06, midZ);
    room.add(sillSide);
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
    room.add(lamp);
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
  (sceneRootRoom || scene).add(tableGroup);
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
    (sceneRootRoom || scene).add(plant);
  }
}

function buildAmbientLights() {
  const hemi = new THREE.HemisphereLight(0x9a8fc7, 0x0a1a17, 0.95);
  scene.add(hemi);
  /* 골든아워 방향광 — 왼쪽 앞 위에서 따뜻하게 내려와 그루터기·바위·소나무 그림자를 길게 드리운다 */
  const dir = new THREE.DirectionalLight(0xffe0ad, 2.4);
  dir.position.set(-12, 15, 9);
  dir.target.position.set(0, 0, 0.5);
  dir.castShadow = true;
  const shadowSize = isMobileViewport() ? 1024 : 2048;
  dir.shadow.mapSize.set(shadowSize, shadowSize);
  const sc = dir.shadow.camera;
  sc.left = -18;
  sc.right = 18;
  sc.top = 16;
  sc.bottom = -16;
  sc.near = 1;
  sc.far = 72;
  dir.shadow.bias = -0.0008;
  dir.shadow.normalBias = 0.045;
  sc.updateProjectionMatrix();
  scene.add(dir);
  scene.add(dir.target);
  /* 뒤쪽에서 스며드는 따뜻한 림 라이트 */
  const warmFill = new THREE.DirectionalLight(0xffb26b, 0.5);
  warmFill.position.set(8, 6, -8);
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
  const spec = beetleSpecFor(member);
  const isAuto = BUILTIN_IDS.indexOf(member.id) >= 0 && BUILTIN_IDS.indexOf(member.id) < 4;
  btn.title = `${member.name} · ${spec.species} · ${member.role}`;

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
  if (isAuto) {
    const autoTag = document.createElement('span');
    autoTag.className = 'sl-auto';
    autoTag.textContent = '자동';
    top.append(autoTag);
  }

  // 종 배지 — 이 AI가 어떤 장수풍뎅이/사슴벌레인지 명판에 그대로 보여 준다
  const species = document.createElement('span');
  species.className = 'sl-species';
  species.textContent = `🪲 ${spec.species}`;

  const status = document.createElement('span');
  status.className = 'sl-status is-idle';
  const dot = document.createElement('i');
  dot.className = 'sl-status-dot';
  dot.setAttribute('aria-hidden', 'true');
  const statusText = document.createElement('span');
  statusText.className = 'sl-status-text';
  statusText.textContent = STATUS_LABEL.idle;
  status.append(dot, statusText);

  btn.append(top, species, status);
  return { btn, emoji, name, species, status, statusText };
}

/* --------------------------------------------------------------------------
   딱정벌레 도감 — AI마다 다른 장수풍뎅이 · 사슴벌레가 이끼 낀 그루터기에 앉아 있다
   (책상과 롤렉스 워치는 모두 걷어 내고, 숲속뷰에 어울리는 자연 조각으로 교체)
   -------------------------------------------------------------------------- */

/* 금속·진주빛 껍질 반사를 위한 작은 숲속 환경맵 (밝은 하늘 + 초록 바닥 + 따뜻한 소프트박스) */
let beetleEnvRT = null;
let beetleEnvSource = null;

function makeBeetleEnvSource() {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d');
  const sky = g.createLinearGradient(0, 0, 0, 512);
  sky.addColorStop(0, '#5d7594');
  sky.addColorStop(0.42, '#a39f86');
  sky.addColorStop(0.56, '#3f5c44');
  sky.addColorStop(1, '#0b1610');
  g.fillStyle = sky;
  g.fillRect(0, 0, 1024, 512);
  // 부드러운 소프트박스 하이라이트 — 갑옷 껍질에 길고 또렷한 반사띠를 만든다
  const strips = [
    { x: 140, y: 40, w: 740, h: 28, a: 0.72, color: '255,244,220' },
    { x: 290, y: 94, w: 480, h: 12, a: 0.34, color: '255,228,180' },
    { x: 60, y: 250, w: 260, h: 18, a: 0.32, color: '190,245,210' },
    { x: 720, y: 282, w: 240, h: 20, a: 0.38, color: '255,214,150' },
  ];
  for (const s of strips) {
    const grad = g.createLinearGradient(0, s.y, 0, s.y + s.h);
    grad.addColorStop(0, `rgba(${s.color},0)`);
    grad.addColorStop(0.5, `rgba(${s.color},${s.a})`);
    grad.addColorStop(1, `rgba(${s.color},0)`);
    g.fillStyle = grad;
    g.fillRect(s.x, s.y, s.w, s.h);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getBeetleEnv() {
  if (beetleEnvRT) return beetleEnvRT.texture;
  if (!renderer) return null;
  try {
    if (!beetleEnvSource) beetleEnvSource = makeBeetleEnvSource();
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    beetleEnvRT = pmrem.fromEquirectangular(beetleEnvSource);
    pmrem.dispose();
  } catch (err) {
    beetleEnvRT = null;
  }
  return beetleEnvRT ? beetleEnvRT.texture : null;
}

/* --- 그루터기 텍스처 (나무껍질 · 나이테 · 이끼 패치) -------------------------- */
function makeBarkTexture(seed) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  const rnd = mulberry32((seed || 1) * 7919 + 13);
  const base = g.createLinearGradient(0, 0, 256, 0);
  base.addColorStop(0, '#3b2a1c');
  base.addColorStop(0.5, '#5c432b');
  base.addColorStop(1, '#33241a');
  g.fillStyle = base;
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 95; i += 1) {
    const x = rnd() * 256;
    const y = rnd() * 256;
    const len = 20 + rnd() * 95;
    g.strokeStyle = rnd() < 0.5 ? `rgba(22,14,9,${0.25 + rnd() * 0.35})` : `rgba(128,96,62,${0.16 + rnd() * 0.22})`;
    g.lineWidth = 1 + rnd() * 4;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + (rnd() - 0.5) * 8, y + len);
    g.stroke();
  }
  for (let i = 0; i < 16; i += 1) {
    const x = rnd() * 256;
    const y = rnd() * 256;
    const r = 6 + rnd() * 16;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(96,138,62,${0.35 + rnd() * 0.25})`);
    gr.addColorStop(1, 'rgba(96,138,62,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRingTexture(seed) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  const rnd = mulberry32((seed || 1) * 3571 + 5);
  const bg = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  bg.addColorStop(0, '#b48a4e');
  bg.addColorStop(0.55, '#9a7440');
  bg.addColorStop(0.86, '#6f4f2b');
  bg.addColorStop(1, '#3f2e1c');
  g.fillStyle = bg;
  g.fillRect(0, 0, 256, 256);
  for (let r = 12; r < 118; r += 5 + rnd() * 6) {
    g.strokeStyle = `rgba(58,38,20,${0.14 + rnd() * 0.3})`;
    g.lineWidth = 1 + rnd() * 1.5;
    g.beginPath();
    g.arc(128, 128, r, 0, Math.PI * 2);
    g.stroke();
  }
  for (let i = 0; i < 5; i += 1) {
    const a = rnd() * Math.PI * 2;
    g.strokeStyle = 'rgba(28,18,10,0.55)';
    g.lineWidth = 1.4;
    g.beginPath();
    g.moveTo(128 + Math.cos(a) * 20, 128 + Math.sin(a) * 20);
    g.lineTo(128 + Math.cos(a + (rnd() - 0.5) * 0.3) * 118, 128 + Math.sin(a + (rnd() - 0.5) * 0.3) * 118);
    g.stroke();
  }
  for (let i = 0; i < 10; i += 1) {
    const a = rnd() * Math.PI * 2;
    const rad = 96 + rnd() * 26;
    const x = 128 + Math.cos(a) * rad;
    const y = 128 + Math.sin(a) * rad;
    const r = 10 + rnd() * 16;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(88,128,54,${0.35 + rnd() * 0.3})`);
    gr.addColorStop(1, 'rgba(88,128,54,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

let mossPatchTex = null;
function getMossPatchTexture() {
  if (mossPatchTex) return mossPatchTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  const rnd = mulberry32(4242);
  for (let i = 0; i < 150; i += 1) {
    const a = rnd() * Math.PI * 2;
    const rad = Math.pow(rnd(), 0.7) * 112;
    const x = 128 + Math.cos(a) * rad;
    const y = 128 + Math.sin(a) * rad;
    const r = 10 + rnd() * 20;
    const green = rnd() < 0.5 ? '52,96,48' : rnd() < 0.5 ? '74,120,52' : '36,72,50';
    const alpha = (1 - rad / 122) * (0.5 + rnd() * 0.4);
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(${green},${alpha})`);
    gr.addColorStop(1, `rgba(${green},0)`);
    g.fillStyle = gr;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  mossPatchTex = new THREE.CanvasTexture(c);
  mossPatchTex.colorSpace = THREE.SRGBColorSpace;
  return mossPatchTex;
}

/* --- 종별 딱정벌레 사양 -----------------------------------------------------
   앞줄(자동 AI 4명)이 주인공이다.
   - pickle      헤라클레스 장수풍뎅이 : 검정 머리·흉부 + 황금빛 올리브/앰버 딱지날개(검은 반점) + 상하 2단 긴 뿔
   - gemini      메탈리퍼 가위사슴벌레 : 길고 가는 가위 모양 큰턱 + 메탈릭 블루·퍼플·청동 광택
   - groq        코카서스 장수풍뎅이 : 3갈래 굵은 뿔 + 메탈릭 에메랄드 그린 광택
   - openrouter  두점박이사슴벌레 : 밝은 황갈색/오렌지골드 몸통 + 앞가슴등판 양옆 까만 점 2개 + 안쪽으로 굽은 큰턱
   뒷줄(수동 AI)은 켜졌을 때만 보인다.
   - gpt         기라파 톱사슴벌레 : 초장 톱니형 큰턱 + 칠흑 광택
   - claude      무지개 사슴벌레 : 에메랄드·퍼플·골드 무지개빛 광택
   - perplexity  네프튠 장수풍뎅이 : 검정 광택 + 길고 날렵한 뿔
   - muse        엘라푸스 사슴벌레 : 길고 우아한 큰턱 + 황금갈색 광택
   -------------------------------------------------------------------------- */
const BEETLE_SPECS = {
  pickle: {
    species: '헤라클레스 장수풍뎅이',
    kind: 'rhino',
    hornType: 'hercules',
    size: 1.05,
    seed: 11,
    stump: { h: 0.9, topR: 0.8, botR: 1.0 },
    shell: {
      head: { color: '#12140d', metalness: 0.28, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.1, iridescence: 0.08 },
      pronotum: { color: '#17190f', metalness: 0.3, roughness: 0.2, clearcoat: 1, iridescence: 0.12, iridescenceIOR: 1.5, iridescenceThicknessRange: [220, 420], envMapIntensity: 0.95 },
      elytra: { color: '#d09a24', metalness: 0.34, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.09, iridescence: 0.22, iridescenceIOR: 1.65, iridescenceThicknessRange: [220, 460], sheen: 0.22, sheenColor: '#ffe08e', envMapIntensity: 1.0 },
      legs: { color: '#1a140c', metalness: 0.28, roughness: 0.34, clearcoat: 0.6 },
      horn: { color: '#2b1b09', metalness: 0.24, roughness: 0.42, clearcoat: 0.55, sheen: 0.3, sheenColor: '#d99a3a', sheenRoughness: 0.6, envMapIntensity: 0.8 },
      belly: { color: '#1a140d', metalness: 0.2, roughness: 0.55, clearcoat: 0.3 },
    },
    spots: { where: 'elytra', items: [[0.18, 0.12, 0.095], [0.5, -0.12, 0.09], [0.3, -0.38, 0.085], [0.58, -0.52, 0.07]] },
  },
  gemini: {
    species: '메탈리퍼 가위사슴벌레',
    kind: 'stag',
    mandible: {
      points: [[0.14, 0.58, 1.05], [0.44, 0.63, 1.36], [0.54, 0.64, 1.78], [0.38, 0.6, 2.14], [0.06, 0.55, 2.4]],
      baseR: 0.066,
      tipR: 0.012,
      teeth: [{ t: 0.5, size: 0.11 }, { t: 0.68, size: 0.14 }, { t: 0.82, size: 0.12 }],
    },
    size: 1.02,
    seed: 23,
    shell: {
      head: { color: '#16295e', metalness: 0.42, roughness: 0.2, clearcoat: 1, iridescence: 0.32, iridescenceIOR: 1.8, iridescenceThicknessRange: [220, 480], envMapIntensity: 1.0 },
      pronotum: { color: '#1a3a8e', metalness: 0.45, roughness: 0.18, clearcoat: 1, iridescence: 0.42, iridescenceIOR: 1.9, iridescenceThicknessRange: [220, 520], envMapIntensity: 1.05 },
      elytra: { color: '#1e429e', metalness: 0.48, roughness: 0.17, clearcoat: 1, clearcoatRoughness: 0.09, iridescence: 0.48, iridescenceIOR: 2.0, iridescenceThicknessRange: [240, 560], sheen: 0.15, sheenColor: '#b18cff', envMapIntensity: 1.1 },
      legs: { color: '#141f48', metalness: 0.4, roughness: 0.26, clearcoat: 0.85, iridescence: 0.25, iridescenceIOR: 1.8, iridescenceThicknessRange: [200, 420] },
      horn: { color: '#1a2a66', metalness: 0.45, roughness: 0.22, clearcoat: 1, iridescence: 0.35, iridescenceIOR: 1.8, iridescenceThicknessRange: [220, 480], envMapIntensity: 1.0 },
      belly: { color: '#0d1530', metalness: 0.35, roughness: 0.45, clearcoat: 0.4 },
    },
  },
  groq: {
    species: '코카서스 장수풍뎅이',
    kind: 'rhino',
    hornType: 'caucasus',
    size: 1.06,
    seed: 37,
    stump: { h: 0.92, topR: 0.82, botR: 1.02 },
    shell: {
      head: { color: '#0e3a2a', metalness: 0.38, roughness: 0.2, clearcoat: 1, iridescence: 0.3, iridescenceIOR: 1.7, iridescenceThicknessRange: [220, 460], envMapIntensity: 1.0 },
      pronotum: { color: '#0f6a45', metalness: 0.42, roughness: 0.19, clearcoat: 1, iridescence: 0.42, iridescenceIOR: 1.85, iridescenceThicknessRange: [220, 500], envMapIntensity: 1.05 },
      elytra: { color: '#118055', metalness: 0.45, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.09, iridescence: 0.5, iridescenceIOR: 1.95, iridescenceThicknessRange: [220, 540], sheen: 0.15, sheenColor: '#7dffd0', envMapIntensity: 1.1 },
      legs: { color: '#0d3a2a', metalness: 0.36, roughness: 0.28, clearcoat: 0.8 },
      horn: { color: '#0e5a3c', metalness: 0.4, roughness: 0.22, clearcoat: 1, iridescence: 0.4, iridescenceIOR: 1.85, iridescenceThicknessRange: [220, 480], envMapIntensity: 1.0 },
      belly: { color: '#08241a', metalness: 0.35, roughness: 0.45, clearcoat: 0.4 },
    },
  },
  openrouter: {
    species: '두점박이사슴벌레',
    kind: 'stag',
    mandible: {
      points: [[0.14, 0.58, 1.05], [0.42, 0.63, 1.3], [0.45, 0.62, 1.62], [0.27, 0.58, 1.88], [0.04, 0.55, 1.98]],
      baseR: 0.082,
      tipR: 0.015,
      teeth: [{ t: 0.56, size: 0.12 }, { t: 0.78, size: 0.1 }],
    },
    size: 1.02,
    seed: 51,
    shell: {
      head: { color: '#c2681a', metalness: 0.26, roughness: 0.24, clearcoat: 1, iridescence: 0.08, iridescenceThicknessRange: [220, 440] },
      pronotum: { color: '#e39126', metalness: 0.3, roughness: 0.22, clearcoat: 1, iridescence: 0.1, sheen: 0.12, sheenColor: '#ffe2a0', envMapIntensity: 1.0 },
      elytra: { color: '#e59c2c', metalness: 0.32, roughness: 0.21, clearcoat: 1, clearcoatRoughness: 0.09, iridescence: 0.12, sheen: 0.15, sheenColor: '#ffeab0', envMapIntensity: 1.0 },
      legs: { color: '#8a4a12', metalness: 0.28, roughness: 0.32, clearcoat: 0.75 },
      horn: { color: '#241508', metalness: 0.3, roughness: 0.28, clearcoat: 1, envMapIntensity: 0.85 },
      belly: { color: '#3a2410', metalness: 0.2, roughness: 0.55, clearcoat: 0.3 },
    },
    spots: { where: 'pronotum' },
  },
  gpt: {
    species: '기라파 톱사슴벌레',
    kind: 'stag',
    mandible: {
      points: [[0.14, 0.58, 1.05], [0.36, 0.64, 1.45], [0.45, 0.65, 2.0], [0.38, 0.63, 2.55], [0.1, 0.58, 2.98]],
      baseR: 0.073,
      tipR: 0.012,
      teeth: [{ t: 0.4, size: 0.09 }, { t: 0.48, size: 0.1 }, { t: 0.56, size: 0.11 }, { t: 0.64, size: 0.12 }, { t: 0.72, size: 0.12 }, { t: 0.8, size: 0.11 }, { t: 0.88, size: 0.09 }],
    },
    size: 1.0,
    seed: 67,
    shell: {
      head: { color: '#0d0c0b', metalness: 0.3, roughness: 0.18, clearcoat: 1 },
      pronotum: { color: '#11100e', metalness: 0.32, roughness: 0.17, clearcoat: 1, iridescence: 0.06, envMapIntensity: 1.0 },
      elytra: { color: '#13110f', metalness: 0.35, roughness: 0.16, clearcoat: 1, iridescence: 0.08, envMapIntensity: 1.05 },
      legs: { color: '#0c0b0a', metalness: 0.3, roughness: 0.3, clearcoat: 0.85 },
      horn: { color: '#100e0c', metalness: 0.35, roughness: 0.22, clearcoat: 1, envMapIntensity: 1.0 },
      belly: { color: '#080706', metalness: 0.3, roughness: 0.5, clearcoat: 0.3 },
    },
  },
  claude: {
    species: '무지개 사슴벌레',
    kind: 'stag',
    rainbow: true,
    mandible: {
      points: [[0.14, 0.58, 1.05], [0.4, 0.63, 1.38], [0.46, 0.62, 1.76], [0.3, 0.58, 2.06], [0.06, 0.55, 2.2]],
      baseR: 0.078,
      tipR: 0.014,
      teeth: [{ t: 0.5, size: 0.11 }, { t: 0.68, size: 0.13 }, { t: 0.84, size: 0.1 }],
    },
    size: 1.0,
    seed: 79,
    shell: {
      head: { color: '#e8e2d2', vertexColors: true, metalness: 0.34, roughness: 0.2, clearcoat: 1, iridescence: 0.3, iridescenceIOR: 1.8, iridescenceThicknessRange: [240, 520], envMapIntensity: 1.0 },
      pronotum: { color: '#e9e4d4', vertexColors: true, metalness: 0.36, roughness: 0.19, clearcoat: 1, iridescence: 0.32, iridescenceIOR: 1.8, iridescenceThicknessRange: [240, 520], envMapIntensity: 1.0 },
      elytra: { color: '#ffffff', vertexColors: true, metalness: 0.36, roughness: 0.19, clearcoat: 1, clearcoatRoughness: 0.09, iridescence: 0.38, iridescenceIOR: 1.9, iridescenceThicknessRange: [250, 560], sheen: 0.15, sheenColor: '#ffe3a0', envMapIntensity: 1.0 },
      legs: { color: '#c9a13e', metalness: 0.48, roughness: 0.26, clearcoat: 0.85 },
      horn: { color: '#c9a445', metalness: 0.48, roughness: 0.24, clearcoat: 1, iridescence: 0.3, iridescenceIOR: 1.85, iridescenceThicknessRange: [220, 480], envMapIntensity: 0.95 },
      belly: { color: '#2b2a22', metalness: 0.35, roughness: 0.45, clearcoat: 0.4 },
    },
  },
  perplexity: {
    species: '네프튠 장수풍뎅이',
    kind: 'rhino',
    hornType: 'neptunus',
    size: 1.03,
    seed: 89,
    shell: {
      head: { color: '#0f1419', metalness: 0.36, roughness: 0.2, clearcoat: 1, iridescence: 0.2, iridescenceIOR: 1.8, iridescenceThicknessRange: [240, 460], envMapIntensity: 1.05 },
      pronotum: { color: '#121920', metalness: 0.38, roughness: 0.19, clearcoat: 1, iridescence: 0.24, iridescenceIOR: 1.8, iridescenceThicknessRange: [240, 480], envMapIntensity: 1.05 },
      elytra: { color: '#141c24', metalness: 0.4, roughness: 0.18, clearcoat: 1, iridescence: 0.28, iridescenceIOR: 1.9, iridescenceThicknessRange: [250, 500], sheen: 0.2, sheenColor: '#7dd3fc', envMapIntensity: 1.1 },
      legs: { color: '#0c1014', metalness: 0.32, roughness: 0.3, clearcoat: 0.85 },
      horn: { color: '#10161c', metalness: 0.36, roughness: 0.22, clearcoat: 1, iridescence: 0.22, iridescenceIOR: 1.8, iridescenceThicknessRange: [240, 460], envMapIntensity: 1.05 },
      belly: { color: '#070808', metalness: 0.3, roughness: 0.5, clearcoat: 0.3 },
    },
  },
  muse: {
    species: '엘라푸스 사슴벌레',
    kind: 'stag',
    mandible: {
      points: [[0.14, 0.58, 1.05], [0.38, 0.64, 1.42], [0.47, 0.65, 1.9], [0.34, 0.6, 2.32], [0.06, 0.56, 2.52]],
      baseR: 0.072,
      tipR: 0.012,
      teeth: [{ t: 0.45, size: 0.09 }, { t: 0.6, size: 0.11 }, { t: 0.74, size: 0.12 }, { t: 0.86, size: 0.09 }],
    },
    size: 1.0,
    seed: 97,
    shell: {
      head: { color: '#8a5518', metalness: 0.34, roughness: 0.2, clearcoat: 1, iridescence: 0.15, iridescenceIOR: 1.75, iridescenceThicknessRange: [220, 460], envMapIntensity: 1.0 },
      pronotum: { color: '#996020', metalness: 0.36, roughness: 0.19, clearcoat: 1, iridescence: 0.18, iridescenceIOR: 1.8, iridescenceThicknessRange: [220, 480], envMapIntensity: 1.0 },
      elytra: { color: '#a36a22', metalness: 0.38, roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.09, iridescence: 0.2, iridescenceIOR: 1.85, iridescenceThicknessRange: [230, 500], sheen: 0.15, sheenColor: '#ffe2a0', envMapIntensity: 1.05 },
      legs: { color: '#4a2c0e', metalness: 0.32, roughness: 0.3, clearcoat: 0.85 },
      horn: { color: '#2a1808', metalness: 0.32, roughness: 0.24, clearcoat: 1, envMapIntensity: 0.9 },
      belly: { color: '#2c1d0e', metalness: 0.3, roughness: 0.5, clearcoat: 0.3 },
    },
  },
};

const BEETLE_SPEC_DEFAULT = {
  species: '에메랄드 장수풍뎅이',
  kind: 'rhino',
  hornType: 'generic',
  size: 1.0,
  seed: 131,
  shell: {
    head: { color: '#16382a', metalness: 0.3, roughness: 0.2, clearcoat: 1 },
    pronotum: { color: '#1a5a3c', metalness: 0.34, roughness: 0.19, clearcoat: 1, iridescence: 0.3, iridescenceIOR: 1.7, iridescenceThicknessRange: [220, 480], envMapIntensity: 1.0 },
    elytra: { color: '#d29a2c', metalness: 0.36, roughness: 0.19, clearcoat: 1, iridescence: 0.32, iridescenceIOR: 1.75, iridescenceThicknessRange: [220, 500], sheen: 0.15, sheenColor: '#ffe6a4', envMapIntensity: 1.05 },
    legs: { color: '#1b3a26', metalness: 0.32, roughness: 0.3, clearcoat: 0.8 },
    horn: { color: '#1a4a32', metalness: 0.34, roughness: 0.24, clearcoat: 1, iridescence: 0.22, envMapIntensity: 0.95 },
    belly: { color: '#122018', metalness: 0.25, roughness: 0.55, clearcoat: 0.3 },
  },
};

function beetleSpecFor(member) {
  return (member && BEETLE_SPECS[member.id]) || BEETLE_SPEC_DEFAULT;
}

/* --- 껍질 재질 · 지오메트리 도우미 ------------------------------------------ */
function beetleMat(opts, env) {
  const o = opts || {};
  const mat = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(o.color || '#241a10'),
    metalness: o.metalness === undefined ? 0.45 : o.metalness,
    roughness: o.roughness === undefined ? 0.22 : o.roughness,
    clearcoat: o.clearcoat === undefined ? 1 : o.clearcoat,
    clearcoatRoughness: o.clearcoatRoughness === undefined ? 0.1 : o.clearcoatRoughness,
    reflectivity: 0.55,
    envMap: env || null,
    envMapIntensity: o.envMapIntensity === undefined ? 0.95 : o.envMapIntensity,
    vertexColors: Boolean(o.vertexColors),
  });
  if (o.iridescence !== undefined) mat.iridescence = o.iridescence;
  if (o.iridescenceIOR !== undefined) mat.iridescenceIOR = o.iridescenceIOR;
  if (o.iridescenceThicknessRange) mat.iridescenceThicknessRange = o.iridescenceThicknessRange;
  if (o.sheen !== undefined && o.sheen > 0) {
    mat.sheen = o.sheen;
    mat.sheenColor = new THREE.Color(o.sheenColor || '#ffffff');
    mat.sheenRoughness = o.sheenRoughness === undefined ? 0.45 : o.sheenRoughness;
  }
  return mat;
}

/* 뿔 · 큰턱 · 다리의 곡선을 따라 굵기가 가늘어지는 관을 만든다 */
function taperedTubeGeometry(points, r0, r1, options) {
  const o = options || {};
  const curve = new THREE.CatmullRomCurve3(
    points.map((p) => (p.isVector3 ? p.clone() : new THREE.Vector3(p[0], p[1], p[2]))),
    false,
    'catmullrom',
    0.5,
  );
  const segments = o.segments || 26;
  const radial = o.radial || 10;
  const frames = curve.computeFrenetFrames(segments, false);
  const pos = [];
  const nor = [];
  const uv = [];
  const idx = [];
  const power = o.taperPower === undefined ? 1.1 : o.taperPower;
  const bulge = o.bulge || 0;
  for (let i = 0; i <= segments; i += 1) {
    const t = i / segments;
    const p = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    let r = r0 + (r1 - r0) * Math.pow(t, power);
    if (bulge) r *= 1 + bulge * Math.sin(Math.PI * t);
    for (let j = 0; j <= radial; j += 1) {
      const a = (j / radial) * Math.PI * 2;
      const sin = Math.sin(a);
      const cos = Math.cos(a);
      const nx = N.x * cos + B.x * sin;
      const ny = N.y * cos + B.y * sin;
      const nz = N.z * cos + B.z * sin;
      pos.push(p.x + nx * r, p.y + ny * r, p.z + nz * r);
      nor.push(nx, ny, nz);
      uv.push(t, j / radial);
    }
  }
  for (let i = 0; i < segments; i += 1) {
    for (let j = 0; j < radial; j += 1) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      const c = b + 1;
      const d = a + 1;
      idx.push(a, d, b, b, d, c);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setIndex(idx);
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.userData.curve = curve;
  return geo;
}

function tubeMesh(points, r0, r1, mat, options) {
  return new THREE.Mesh(taperedTubeGeometry(points, r0, r1, options), mat);
}

/* 무지개 사슴벌레 — 에메랄드 → 청록 → 퍼플 → 골드 그라데이션 정점 색 */
function applyRainbowColors(geo) {
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const stops = [
    new THREE.Color('#12a86f'),
    new THREE.Color('#2384e8'),
    new THREE.Color('#8a3ff0'),
    new THREE.Color('#f0b02e'),
    new THREE.Color('#16a56c'),
  ];
  for (let i = 0; i < pos.count; i += 1) {
    const z = pos.getZ(i);
    const x = pos.getX(i);
    const t = THREE.MathUtils.clamp((z * 0.9 + x * 0.35 + 1) / 2, 0, 1);
    const f = t * (stops.length - 1);
    const i0 = Math.floor(f);
    const i1 = Math.min(stops.length - 1, i0 + 1);
    const c = stops[i0].clone().lerp(stops[i1], f - i0);
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/* --- 딱정벌레 한 마리 조립 -------------------------------------------------- */
function buildBeetle(member, spec, env) {
  const root = new THREE.Group();
  root.name = `beetle-${member.id}`;
  const isStag = spec.kind === 'stag';

  const mats = {
    head: beetleMat(spec.shell.head, env),
    pronotum: beetleMat(spec.shell.pronotum, env),
    elytra: beetleMat(spec.shell.elytra, env),
    legs: beetleMat(spec.shell.legs, env),
    horn: beetleMat(spec.shell.horn, env),
    belly: beetleMat(spec.shell.belly || { color: '#17120c', metalness: 0.2, roughness: 0.55, clearcoat: 0.3 }, env),
    eye: new THREE.MeshStandardMaterial({ color: 0x050506, roughness: 0.34, metalness: 0.05, envMap: env || null, envMapIntensity: 0.25 }),
    spot: beetleMat({ color: '#0a0705', metalness: 0.3, roughness: 0.28, clearcoat: 1 }, env),
  };

  const body = new THREE.Group();
  body.name = 'beetle-body';
  root.add(body);

  // 1) 배 밑면
  const belly = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), mats.belly);
  belly.scale.set(0.42, 0.26, 0.86);
  belly.position.set(0, 0.38, -0.1);
  body.add(belly);

  // 2) 딱지날개 — 좌우 두 장을 살짝 겹쳐 가운데 날개 이음매를 남긴다
  for (const cx of [-0.225, 0.225]) {
    const elyGeo = new THREE.SphereGeometry(1, 30, 22);
    if (spec.rainbow) applyRainbowColors(elyGeo);
    const ely = new THREE.Mesh(elyGeo, mats.elytra);
    ely.scale.set(0.3, 0.42, 0.84);
    ely.position.set(cx, 0.52, -0.3);
    body.add(ely);
  }
  const seam = new THREE.Mesh(
    new THREE.BoxGeometry(0.03, 0.06, 1.62),
    new THREE.MeshStandardMaterial({ color: 0x0a0705, roughness: 0.75, metalness: 0.2 }),
  );
  seam.position.set(0, 0.79, -0.3);
  body.add(seam);

  // 3) 앞가슴등판(흉부)
  const pronotumGeo = new THREE.SphereGeometry(1, 32, 24);
  if (spec.rainbow) applyRainbowColors(pronotumGeo);
  const pronotum = new THREE.Mesh(pronotumGeo, mats.pronotum);
  pronotum.scale.set(0.56, 0.37, 0.44);
  pronotum.position.set(0, 0.58, 0.3);
  body.add(pronotum);

  // 작은방패판 (날개 사이 앞쪽의 삼각 조각)
  const scutGeo = new THREE.SphereGeometry(1, 18, 12);
  if (spec.rainbow) applyRainbowColors(scutGeo);
  const scutellum = new THREE.Mesh(scutGeo, spec.rainbow ? mats.pronotum : mats.spot);
  scutellum.scale.set(0.075, 0.03, 0.1);
  scutellum.position.set(0, 0.875, 0.5);
  body.add(scutellum);

  // 4) 무늬 — 딱지날개 검은 반점(헤라클레스) / 앞가슴등판 양옆 까만 점 2개(두점박이)
  if (spec.spots && spec.spots.where === 'elytra') {
    for (const side of [-1, 1]) {
      for (const [u, v, r] of spec.spots.items) {
        const w = Math.sqrt(Math.max(0.04, 1 - u * u - v * v));
        const spot = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), mats.spot);
        spot.scale.set(r, r * 0.42, r * 1.2);
        spot.position.set(side * (0.225 + u * 0.3), 0.52 + w * 0.42 - r * 0.06, -0.3 + v * 0.84);
        spot.rotation.set(v * 0.5, 0, -side * (0.25 + u * 0.45));
        body.add(spot);
      }
    }
  } else if (spec.spots && spec.spots.where === 'pronotum') {
    for (const side of [-1, 1]) {
      const spot = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 12), mats.spot);
      spot.scale.set(0.12, 0.052, 0.105);
      spot.position.set(side * 0.275, 0.9, 0.335);
      spot.rotation.set(0.1, 0, -side * 0.5);
      body.add(spot);
    }
  }

  // 5) 머리 — 목 피벗에 매달아 끄덕이게
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 0.55, 0.62);
  body.add(headGroup);

  const headGeo = new THREE.SphereGeometry(1, 26, 18);
  if (spec.rainbow) applyRainbowColors(headGeo);
  const head = new THREE.Mesh(headGeo, mats.head);
  head.scale.set(isStag ? 0.34 : 0.29, isStag ? 0.23 : 0.24, 0.28);
  head.position.set(0, 0.02, 0.24);
  headGroup.add(head);

  const faceGeo = new THREE.SphereGeometry(1, 18, 12);
  if (spec.rainbow) applyRainbowColors(faceGeo);
  const face = new THREE.Mesh(faceGeo, mats.head);
  face.scale.set(isStag ? 0.26 : 0.2, 0.1, 0.13);
  face.position.set(0, 0.0, 0.47);
  headGroup.add(face);

  // 6) 겹눈
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.066, 16, 12), mats.eye);
    eye.position.set(side * (isStag ? 0.3 : 0.25), 0.09, 0.3);
    headGroup.add(eye);
  }

  // 7) 더듬이 (팔꿈치형 + 부챗살 끝)
  const antennae = [];
  for (const side of [-1, 1]) {
    const ant = new THREE.Group();
    ant.position.set(side * (isStag ? 0.29 : 0.21), 0.08, 0.34);
    ant.add(
      tubeMesh(
        [[0, 0, 0], [side * 0.2, 0.05, 0.06], [side * 0.34, 0.14, 0.2]],
        0.028,
        0.018,
        mats.legs,
        { segments: 12, radial: 7 },
      ),
    );
    for (let k = 0; k < 3; k += 1) {
      const club = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), mats.legs);
      club.scale.set(0.078, 0.022, 0.05);
      club.position.set(side * (0.36 + k * 0.012), 0.155 + k * 0.038, 0.24 + k * 0.04);
      club.rotation.set(-0.5 + k * 0.45, side * 0.35, side * -0.25);
      ant.add(club);
    }
    headGroup.add(ant);
    antennae.push(ant);
  }

  // 8) 다리 여섯 개 — 그루터기 위를 움켜쥔다
  const legDefs = [
    { z: 0.34, kz: 0.16, fz: 0.3, hipX: 0.36, kneeX: 0.72, footX: 0.84, lift: 0.0 },
    { z: -0.04, kz: 0.03, fz: 0.05, hipX: 0.42, kneeX: 0.82, footX: 0.92, lift: 0.04 },
    { z: -0.44, kz: -0.22, fz: -0.26, hipX: 0.4, kneeX: 0.78, footX: 0.88, lift: 0.0 },
  ];
  for (const def of legDefs) {
    for (const side of [-1, 1]) {
      const hip = [side * def.hipX, 0.4, def.z];
      const knee = [side * def.kneeX, 0.54 + def.lift, def.kz];
      const ankle = [side * (def.footX - 0.04), 0.13, def.fz];
      const foot = [side * def.footX, 0.012, def.fz + (def.z > 0 ? 0.1 : -0.05)];
      body.add(
        tubeMesh([hip, [side * (def.hipX + 0.12), 0.42, (def.z + def.kz) / 2], knee], 0.068, 0.05, mats.legs, { segments: 10, radial: 7 }),
        tubeMesh([knee, [side * (def.footX - 0.02), 0.34, (def.kz + def.fz) / 2], ankle], 0.05, 0.032, mats.legs, { segments: 10, radial: 7 }),
        tubeMesh([ankle, foot], 0.03, 0.012, mats.legs, { segments: 6, radial: 6 }),
      );
      const joint = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 8), mats.legs);
      joint.position.set(knee[0], knee[1], knee[2]);
      body.add(joint);
      for (const dz of [-0.045, 0.045]) {
        const claw = new THREE.Mesh(new THREE.ConeGeometry(0.017, 0.085, 6), mats.legs);
        claw.position.set(foot[0] + side * 0.02, 0.02, foot[2] + dz);
        claw.rotation.x = dz > 0 ? 1.0 : -1.0;
        body.add(claw);
      }
    }
  }

  // 9) 사슴벌레 큰턱 — 머리 앞에서 좌우 한 쌍, 안쪽으로 톱니
  const mandibles = [];
  if (spec.mandible) {
    const md = spec.mandible;
    for (const side of [-1, 1]) {
      const pts = md.points.map(([x, y, z]) => [x * side, y, z]);
      const base = pts[0];
      const localPts = pts.map(([x, y, z]) => [x - base[0], y - base[1], z - base[2]]);
      const holder = new THREE.Group();
      holder.position.set(base[0], base[1] - 0.55, base[2] - 0.62);
      const geo = taperedTubeGeometry(localPts, md.baseR, md.tipR, { segments: 32, radial: 10, taperPower: 1.12 });
      holder.add(new THREE.Mesh(geo, mats.horn));
      const curve = geo.userData.curve;
      for (const tooth of md.teeth || []) {
        const p = curve.getPointAt(tooth.t);
        const size = tooth.size || 0.12;
        const cone = new THREE.Mesh(new THREE.ConeGeometry(size * 0.42, size, 8), mats.horn);
        cone.position.set(p.x - side * size * 0.2, p.y + 0.005, p.z - 0.01);
        cone.rotation.z = side * (Math.PI / 2);
        holder.add(cone);
      }
      const tipP = localPts[localPts.length - 1];
      const tipBall = new THREE.Mesh(new THREE.SphereGeometry(md.tipR * 2.2, 10, 8), mats.horn);
      tipBall.position.set(tipP[0], tipP[1], tipP[2]);
      holder.add(tipBall);
      headGroup.add(holder);
      mandibles.push({ side, group: holder });
    }
  }

  // 10) 장수풍뎅이 뿔 — 종마다 다른 뿔 구성
  if (spec.hornType) {
    const hornMat = mats.horn;
    const addHorn = (parent, pts, r0, r1, opts, offset) => {
      const b = offset || [0, 0, 0];
      const local = pts.map(([x, y, z]) => [x - b[0], y - b[1], z - b[2]]);
      const geo = taperedTubeGeometry(local, r0, r1, { segments: 30, radial: 12, taperPower: 1.25, ...(opts || {}) });
      parent.add(new THREE.Mesh(geo, hornMat));
      return geo.userData.curve;
    };
    const addTeeth = (parent, curve, teeth) => {
      for (const tooth of teeth) {
        const p = curve.getPointAt(tooth.t);
        const size = tooth.size || 0.15;
        const cone = new THREE.Mesh(new THREE.ConeGeometry(size * 0.42, size, 8), hornMat);
        const dir = new THREE.Vector3(tooth.dir[0], tooth.dir[1], tooth.dir[2]).normalize();
        cone.position.set(p.x + dir.x * size * 0.22, p.y + dir.y * size * 0.22, p.z + dir.z * size * 0.22);
        cone.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
        parent.add(cone);
      }
    };
    const headOffset = [0, 0.55, 0.62];
    if (spec.hornType === 'hercules') {
      // 위쪽 가슴뿔 — 앞으로 길게 뻗어 끝이 살짝 아래로 굽는다
      const upCurve = addHorn(body, [[0, 0.86, 0.3], [0, 1.2, 0.64], [0, 1.44, 1.18], [0, 1.4, 1.74], [0, 1.14, 2.14]], 0.145, 0.034, { bulge: 0.05 });
      addTeeth(body, upCurve, [
        { t: 0.62, size: 0.14, dir: [0, -1, 0.15] },
        { t: 0.74, size: 0.14, dir: [0, -1, 0.25] },
        { t: 0.85, size: 0.12, dir: [0, -1, 0.35] },
      ]);
      // 아래쪽 머리뿔 — 위로 굽어 올라가 위 뿔과 집게를 이룬다
      const lowCurve = addHorn(headGroup, [[0, 0.58, 1.0], [0, 0.68, 1.32], [0, 0.85, 1.66], [0, 1.06, 1.93]], 0.11, 0.028, {}, headOffset);
      addTeeth(headGroup, lowCurve, [
        { t: 0.52, size: 0.11, dir: [0, 1, 0.2] },
        { t: 0.7, size: 0.11, dir: [0, 1, 0.25] },
        { t: 0.84, size: 0.09, dir: [0, 1, 0.3] },
      ]);
    } else if (spec.hornType === 'caucasus') {
      // 가슴 양옆의 굵은 두 뿔 + 머리의 세 번째 뿔 = 3갈래
      for (const side of [-1, 1]) {
        const curve = addHorn(
          body,
          [[side * 0.26, 0.82, 0.34], [side * 0.42, 1.12, 0.72], [side * 0.5, 1.36, 1.18], [side * 0.42, 1.48, 1.62], [side * 0.26, 1.5, 1.92]],
          0.14,
          0.032,
          { bulge: 0.04 },
        );
        addTeeth(body, curve, [{ t: 0.78, size: 0.12, dir: [-side * 0.65, -0.75, 0.1] }]);
      }
      const midCurve = addHorn(headGroup, [[0, 0.6, 0.98], [0, 0.96, 1.24], [0, 1.24, 1.54], [0, 1.4, 1.88]], 0.135, 0.034, { bulge: 0.03 }, headOffset);
      addTeeth(headGroup, midCurve, [{ t: 0.72, size: 0.11, dir: [0, 0.25, 1] }]);
    } else if (spec.hornType === 'neptunus') {
      const upCurve = addHorn(body, [[0, 0.86, 0.32], [0, 1.15, 0.66], [0, 1.34, 1.18], [0, 1.36, 1.72], [0, 1.2, 2.22], [0, 0.98, 2.55]], 0.12, 0.022, { bulge: 0.04 });
      addTeeth(body, upCurve, [
        { t: 0.66, size: 0.12, dir: [0, -1, 0.2] },
        { t: 0.78, size: 0.11, dir: [0, -1, 0.3] },
        { t: 0.88, size: 0.1, dir: [0, -1, 0.35] },
      ]);
      const lowCurve = addHorn(headGroup, [[0, 0.58, 1.0], [0, 0.7, 1.36], [0, 0.88, 1.74], [0, 1.04, 2.02], [0, 1.14, 2.22]], 0.1, 0.02, {}, headOffset);
      addTeeth(headGroup, lowCurve, [
        { t: 0.55, size: 0.1, dir: [0, 1, 0.2] },
        { t: 0.72, size: 0.09, dir: [0, 1, 0.25] },
        { t: 0.86, size: 0.08, dir: [0, 1, 0.3] },
      ]);
    } else {
      // generic — 커스텀 AI용 무난한 장수풍뎅이 뿔
      const upCurve = addHorn(body, [[0, 0.86, 0.32], [0, 1.1, 0.64], [0, 1.25, 1.06], [0, 1.17, 1.46]], 0.125, 0.03);
      addTeeth(body, upCurve, [{ t: 0.7, size: 0.1, dir: [0, -1, 0.2] }]);
      const lowCurve = addHorn(headGroup, [[0, 0.58, 1.0], [0, 0.7, 1.3], [0, 0.88, 1.56], [0, 0.99, 1.72]], 0.095, 0.025, {}, headOffset);
      addTeeth(headGroup, lowCurve, [{ t: 0.65, size: 0.08, dir: [0, 1, 0.25] }]);
    }
  }

  return { root, body, headGroup, antennae, mandibles };
}

/* --- 이끼 낀 그루터기 -------------------------------------------------------- */
function seedFromId(id) {
  return String(id || 'x')
    .split('')
    .reduce((acc, ch) => (acc * 33 + ch.charCodeAt(0)) & 0x7fffffff, 7);
}

function buildStump(member, spec) {
  const seed = spec.seed || seedFromId(member.id);
  const rnd = mulberry32(seed * 977 + 3);
  const cfg = spec.stump || {};
  const h = cfg.h === undefined ? 0.86 + rnd() * 0.1 : cfg.h;
  const topR = cfg.topR === undefined ? 0.8 : cfg.topR;
  const botR = cfg.botR === undefined ? 1.0 : cfg.botR;
  const group = new THREE.Group();
  group.name = 'mossy-stump';
  const textures = [];

  const barkTex = makeBarkTexture(seed);
  barkTex.repeat.set(3, 1.4);
  textures.push(barkTex);
  const ringTex = makeRingTexture(seed + 7);
  textures.push(ringTex);

  const barkMat = new THREE.MeshStandardMaterial({ map: barkTex, bumpMap: barkTex, bumpScale: 0.045, roughness: 0.94, metalness: 0.02 });
  const cutMat = new THREE.MeshStandardMaterial({ map: ringTex, bumpMap: ringTex, bumpScale: 0.02, roughness: 0.82, metalness: 0.02 });
  const mossMats = [
    new THREE.MeshStandardMaterial({ color: 0x4d7a2e, roughness: 1 }),
    new THREE.MeshStandardMaterial({ color: 0x6a9a3d, roughness: 1 }),
    new THREE.MeshStandardMaterial({ color: 0x3a6127, roughness: 1 }),
  ];
  registerStageMat(barkMat);
  registerStageMat(cutMat);
  for (const mm of mossMats) registerStageMat(mm);

  // 원줄기 — 정점을 살짝 울퉁불퉁하게
  const trunkGeo = new THREE.CylinderGeometry(topR, botR, h, 20, 5, true);
  const pos = trunkGeo.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const a = Math.atan2(z, x);
    const wob = 1 + Math.sin(a * 3 + y * 4 + seed) * 0.045 + Math.sin(a * 7 - y * 6) * 0.025;
    pos.setX(i, x * wob);
    pos.setZ(i, z * wob);
  }
  trunkGeo.computeVertexNormals();
  const trunk = new THREE.Mesh(trunkGeo, barkMat);
  trunk.position.y = h / 2;
  trunk.castShadow = true;
  trunk.receiveShadow = true;
  group.add(trunk);

  // 윗면 나이테
  const topCap = new THREE.Mesh(new THREE.CircleGeometry(topR * 0.985, 28), cutMat);
  topCap.rotation.x = -Math.PI / 2;
  topCap.position.y = h + 0.004;
  topCap.receiveShadow = true;
  group.add(topCap);

  // 벌어진 뿌리 버팀목
  for (let i = 0; i < 5; i += 1) {
    const a = (i / 5) * Math.PI * 2 + rnd() * 0.5;
    const len = 0.34 + rnd() * 0.18;
    const root = new THREE.Mesh(new THREE.ConeGeometry(0.2, len, 7), barkMat);
    root.position.set(Math.cos(a) * (botR * 0.86), len * 0.28, Math.sin(a) * (botR * 0.86));
    root.rotation.set(Math.sin(a) * 1.15, 0, -Math.cos(a) * 1.15);
    root.castShadow = true;
    group.add(root);
  }

  // 이끼 쿠션 — 윗면 가장자리와 옆면에 둥글게
  for (let i = 0; i < 10; i += 1) {
    const a = rnd() * Math.PI * 2;
    const rTop = rnd() < 0.55;
    const mat = mossMats[Math.floor(rnd() * mossMats.length)];
    const blob = new THREE.Mesh(new THREE.IcosahedronGeometry(0.18 + rnd() * 0.1, 1), mat);
    const rr = rTop ? topR * (0.62 + rnd() * 0.34) : botR * (0.7 + rnd() * 0.25);
    blob.position.set(Math.cos(a) * rr, rTop ? h + 0.02 : 0.14 + rnd() * (h * 0.55), Math.sin(a) * rr);
    blob.scale.set(1.5 + rnd() * 0.6, 0.45 + rnd() * 0.3, 1.2 + rnd() * 0.5);
    blob.rotation.y = rnd() * 3;
    group.add(blob);
  }

  // 작은 버섯 한 쌍
  for (let i = 0; i < 2; i += 1) {
    const a = rnd() * Math.PI * 2;
    const rr = topR * (0.74 + rnd() * 0.18);
    const m = new THREE.Group();
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 0.14, 7), new THREE.MeshStandardMaterial({ color: 0xf0e6cc, roughness: 0.8 }));
    stem.position.y = 0.07;
    m.add(stem);
    const cap = new THREE.Mesh(
      new THREE.SphereGeometry(0.085, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: i === 0 ? 0xd9893a : 0xc75a34, roughness: 0.55 }),
    );
    cap.position.y = 0.13;
    cap.scale.y = 0.72;
    m.add(cap);
    m.position.set(Math.cos(a) * rr, h - 0.01, Math.sin(a) * rr);
    group.add(m);
  }

  return { group, h, textures };
}

/* --------------------------------------------------------------------------
   실사 딱정벌레 사진 (assets/beetles/{id}.png) — 그루터기 위 스프라이트
   - 사진을 못 불러오면 기존 3D 메쉬(buildBeetle)가 그대로 폴백으로 보인다
   - 클릭 히트박스 · 명판 · 선택 하이라이트 · 작업 중 맥박 · 카메라 포커스는 그대로
   -------------------------------------------------------------------------- */
function beetlePhotoKey(memberId) {
  return BEETLE_SPECS[memberId] ? memberId : 'custom';
}

function getBeetlePhoto(memberId, onDone) {
  const key = beetlePhotoKey(memberId);
  let entry = beetlePhotoCache.get(key);
  if (!entry) {
    entry = { state: 'loading', texture: null, aspect: 1, waiters: [] };
    beetlePhotoCache.set(key, entry);
    if (!beetlePhotoLoader) beetlePhotoLoader = new THREE.TextureLoader();
    beetlePhotoLoader.load(
      `${ASSET_BEETLE_DIR}${key}.png`,
      (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.anisotropy = renderer ? Math.min(8, renderer.capabilities.getMaxAnisotropy()) : 4;
        entry.texture = tex;
        const img = tex.image;
        entry.aspect = img && img.height ? img.width / img.height : 0.7;
        entry.state = 'ok';
        const waiters = entry.waiters;
        entry.waiters = [];
        for (const cb of waiters) cb(entry);
      },
      undefined,
      () => {
        entry.state = 'error';
        const waiters = entry.waiters;
        entry.waiters = [];
        for (const cb of waiters) cb(entry);
      },
    );
  }
  if (entry.state === 'ok' || entry.state === 'error') onDone(entry);
  else entry.waiters.push(onDone);
  return entry;
}

/* 사진 비율에 맞춘 스프라이트 크기(월드 단위) — 가로로 긴 종은 폭, 세로로 긴 종은 높이 기준 */
function beetlePhotoSize(aspect) {
  if (aspect >= 1.15) {
    const w = 2.25;
    return { w, h: w / aspect };
  }
  const h = 1.82;
  return { w: h * aspect, h };
}

function createBeetlePhoto(stumpTop) {
  const group = new THREE.Group();
  group.name = 'beetle-photo';
  // 접촉 그림자(AO 원형) — 그루터기 윗면에 살짝 깔린다
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1, 1),
    new THREE.MeshBasicMaterial({
      map: getContactShadowTexture(),
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.set(0, stumpTop + 0.007, 0.06);
  shadow.scale.set(1.25, 0.8, 1);
  shadow.renderOrder = 5;
  shadow.visible = false;
  group.add(shadow);

  const mat = new THREE.SpriteMaterial({
    transparent: true,
    alphaTest: 0.04,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.center.set(0.5, 0); // 발밑이 그루터기 윗면에 닿도록 아래 기준
  sprite.position.set(0, stumpTop + 0.015, 0.06);
  sprite.scale.set(1, 1, 1);
  sprite.visible = false;
  sprite.renderOrder = 6;
  group.add(sprite);

  return {
    group,
    sprite,
    shadow,
    w: 1,
    h: 1,
    baseY: stumpTop + 0.015,
    aspect: 1,
    loaded: false,
    failed: false,
  };
}

function applyBeetlePhoto(photo, post, entry) {
  if (entry.state === 'ok' && entry.texture) {
    const dims = beetlePhotoSize(entry.aspect || 1);
    photo.w = dims.w;
    photo.h = dims.h;
    photo.aspect = entry.aspect || 1;
    photo.sprite.material.map = entry.texture;
    photo.sprite.material.needsUpdate = true;
    photo.sprite.scale.set(dims.w, dims.h, 1);
    photo.sprite.visible = true;
    photo.shadow.visible = true;
    photo.shadow.scale.set(Math.max(0.75, dims.w * 0.6), Math.max(0.55, Math.min(1.05, dims.h * 0.52 + 0.28)), 1);
    photo.loaded = true;
    if (post && post.beetleRoot) post.beetleRoot.visible = false;
    shadowDirty = true;
  } else {
    photo.failed = true;
    photo.sprite.visible = false;
    photo.shadow.visible = false;
    if (post && post.beetleRoot) post.beetleRoot.visible = true;
  }
}

/* --- AI별 딱정벌레 자리(그루터기 + 딱정벌레 + 명판 + 상태 오라) ------------- */
function createPost(member) {
  const spec = beetleSpecFor(member);
  const env = getBeetleEnv();
  const color = new THREE.Color(member.color || FALLBACK_COLOR);
  const bright = color.clone().lerp(new THREE.Color(0xffffff), 0.25);
  const group = new THREE.Group();
  group.name = `beetle-post-${member.id}`;

  const stumpInfo = buildStump(member, spec);
  group.add(stumpInfo.group);
  const stumpTop = stumpInfo.h;

  const beetle = buildBeetle(member, spec, env);
  beetle.root.position.y = stumpTop + 0.012;
  beetle.root.scale.setScalar(spec.size || 1);
  group.add(beetle.root);

  // 실사 사진 딱정벌레 (사진 로딩 성공 시 3D 메쉬는 숨김, 실패 시 그대로 폴백)
  const photo = createBeetlePhoto(stumpTop);
  group.add(photo.group);

  // 바닥 이끼 패치
  const groundPatch = new THREE.Mesh(
    new THREE.PlaneGeometry(3.0, 3.0),
    new THREE.MeshStandardMaterial({ map: getMossPatchTexture(), transparent: true, roughness: 1, metalness: 0, depthWrite: false }),
  );
  groundPatch.rotation.x = -Math.PI / 2;
  groundPatch.position.set(0, 0.016, 0.02);
  groundPatch.renderOrder = 2;
  group.add(groundPatch);

  // 시그니처 컬러 바닥 글로우 + 링
  const floorGlow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.5, 3.5),
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: bright,
      transparent: true,
      opacity: 0.26,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  floorGlow.rotation.x = -Math.PI / 2;
  floorGlow.position.set(0, 0.024, 0.05);
  floorGlow.renderOrder = 3;
  group.add(floorGlow);

  const ringMat = new THREE.MeshBasicMaterial({
    color: bright,
    transparent: true,
    opacity: 0.85,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
  });
  const ring = new THREE.Mesh(new THREE.RingGeometry(1.32, 1.42, 80), ringMat);
  ring.rotation.x = -Math.PI / 2;
  ring.position.set(0, 0.034, 0.05);
  ring.renderOrder = 4;
  group.add(ring);
  const ringOuter = new THREE.Mesh(new THREE.RingGeometry(1.6, 1.64, 80), ringMat.clone());
  ringOuter.material.opacity = 0.22;
  ringOuter.rotation.x = -Math.PI / 2;
  ringOuter.position.set(0, 0.032, 0.05);
  ringOuter.renderOrder = 4;
  group.add(ringOuter);

  // 상태 반딧불 — 평소엔 거의 숨어 있다가 작업 중/답변 완료 때 밝아진다
  const fireflies = [];
  for (let i = 0; i < 5; i += 1) {
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: bright,
        transparent: true,
        opacity: 0.05,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    sprite.scale.setScalar(0.18 + (i % 3) * 0.06);
    group.add(sprite);
    fireflies.push({
      sprite,
      phase: (i / 5) * Math.PI * 2,
      radius: 0.72 + (i % 2) * 0.26,
      speed: 0.55 + (i % 3) * 0.18,
      height: stumpTop + 1.2 + (i % 3) * 0.34,
    });
  }

  const auraSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: bright,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  auraSprite.position.set(0, stumpTop + 1.05, -0.15);
  auraSprite.scale.set(2.6, 2.0, 1);
  group.add(auraSprite);

  // 클릭 영역 (보이지 않는 히트박스)
  const hit = new THREE.Mesh(
    new THREE.BoxGeometry(2.5, 3.0, 2.4),
    new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false }),
  );
  hit.position.set(0, stumpTop + 0.9, 0.12);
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

  const post = {
    id: member.id,
    member,
    spec,
    group,
    hit,
    label,
    stumpTop,
    layoutScale: 1,
    beetleRoot: beetle.root,
    body: beetle.body,
    headGroup: beetle.headGroup,
    antennae: beetle.antennae,
    mandibles: beetle.mandibles,
    fireflies,
    auraSprite,
    ring,
    ringOuter,
    floorGlow,
    groundPatch,
    photo,
    textures: stumpInfo.textures,
    status: member.status || 'idle',
    workMix: member.status === 'working' ? 1 : 0,
    doneMix: member.status === 'done' ? 1 : 0,
    secondAngle: Math.random() * 360,
    x: 0,
    z: 0,
    yaw: 0,
    labelAnchor: new THREE.Vector3(0, 2.6, 0),
    phase: Math.random() * Math.PI * 2,
    lastTransform: '',
    lastOpacity: -1,
  };
  posts.set(member.id, post);
  hitMeshes.push(hit);
  getBeetlePhoto(member.id, (entry) => applyBeetlePhoto(photo, post, entry));
  return post;
}

function disposePost(post) {
  const idx = hitMeshes.indexOf(post.hit);
  if (idx >= 0) hitMeshes.splice(idx, 1);
  if (post.group.parent) post.group.parent.remove(post.group);
  post.group.traverse((node) => {
    if (node.geometry) node.geometry.dispose();
    if (node.material) {
      const mats = Array.isArray(node.material) ? node.material : [node.material];
      for (const mat of mats) mat.dispose();
    }
  });
  if (Array.isArray(post.textures)) {
    for (const tex of post.textures) {
      if (tex && typeof tex.dispose === 'function') tex.dispose();
    }
  }
  if (post.label && post.label.btn && post.label.btn.parentNode) {
    post.label.btn.parentNode.removeChild(post.label.btn);
  }
  posts.delete(post.id);
}

function removePost(id) {
  const post = posts.get(id);
  if (post) disposePost(post);
}

function updatePostStatus(post, status) {
  const s = STATUS_LABEL[status] ? status : 'idle';
  post.status = s;
  post.label.status.className = `sl-status is-${s}`;
  post.label.statusText.textContent = STATUS_LABEL[s];
  post.label.btn.dataset.status = s;
  post.label.btn.setAttribute(
    'aria-label',
    `${post.member.name} · ${post.spec.species} · ${STATUS_LABEL[s]} — 이 AI의 딱정벌레로 카메라 이동`,
  );
  post.label.btn.setAttribute('aria-pressed', post.id === selectedId ? 'true' : 'false');
}

/* 앞줄(자동 AI 4명)은 카메라 가까이 부채꼴로, 뒷줄(수동 AI)은 그 뒤로 물린다 */
function layoutPosts() {
  shadowDirty = true; // 멤버 배치가 바뀌면 (그림자를 켠 경우) 그림자 맵을 한 번만 갱신
  const layout = isCompact ? POST_SLOTS_COMPACT : POST_SLOTS_WIDE;
  const scale = isCompact ? 0.8 : 1;
  let customIndex = 0;
  for (const member of roster) {
    const post = posts.get(member.id);
    if (!post) continue;
    const builtinIndex = BUILTIN_IDS.indexOf(member.id);
    let slot;
    if (builtinIndex >= 0 && builtinIndex < 4) {
      slot = layout.front[builtinIndex];
    } else if (builtinIndex >= 4) {
      slot = layout.back[builtinIndex - 4];
    } else {
      slot = layout.custom[Math.min(layout.custom.length - 1, customIndex)];
      customIndex += 1;
    }
    const yaw = -slot.x * (isCompact ? 0.075 : 0.045);
    const specSize = post.spec.size || 1;
    post.x = slot.x;
    post.z = slot.z;
    post.yaw = yaw;
    post.layoutScale = scale;
    post.group.scale.setScalar(scale);
    post.group.position.set(slot.x, 0, slot.z);
    post.group.rotation.y = yaw;
    post.labelAnchor.set(slot.x, (post.stumpTop + 1.85 * specSize) * scale + 0.36, slot.z);
  }
}

function updateTableDisplay() {
  if (!tableGroup) return;
  if (sceneRootRoom && tableGroup.parent !== sceneRootRoom) sceneRootRoom.add(tableGroup);
  // 숲속뷰는 순수 자연 무대 — 회의 테이블은 도시뷰(인테리어)에서만 보인다
  tableGroup.visible = backdrop.mode === 'city' && !isCompact;
  if (isCompact) {
    tableGroup.position.set(0, 0, -5.9);
    tableGroup.scale.setScalar(0.66);
  } else {
    tableGroup.position.set(0, 0, -5.35);
    tableGroup.scale.setScalar(1);
  }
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

  for (const id of Array.from(posts.keys())) {
    if (!seen.has(id)) removePost(id);
  }

  for (const member of next) {
    let post = posts.get(member.id);
    if (
      post &&
      (post.member.name !== member.name ||
        post.member.role !== member.role ||
        post.member.color !== member.color ||
        post.member.emoji !== member.emoji)
    ) {
      removePost(member.id);
      post = null;
    }
    if (!post) post = createPost(member);
    post.member = member;
    updatePostStatus(post, member.status);
  }

  roster = next;
  layoutPosts();
  updateTableDisplay();
  rebuildMemberPills();

  if (currentView.indexOf('member:') === 0 && !posts.has(currentView.slice(7))) {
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
  for (const [id, post] of posts) {
    const selected = id === selectedId;
    post.label.btn.classList.toggle('is-selected', selected);
    post.label.btn.setAttribute('aria-pressed', selected ? 'true' : 'false');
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
    const post = posts.get(id);
    if (post) {
      const yaw = post.yaw;
      const s = post.layoutScale || 1;
      const offset = (isCompact ? new THREE.Vector3(0.18, 2.5, 4.4) : new THREE.Vector3(0.45, 2.9, 3.7)).applyAxisAngle(Y_AXIS, yaw);
      const targetOffset = new THREE.Vector3(0, (post.stumpTop + (isCompact ? 0.78 : 0.72)) * s, 0.15).applyAxisAngle(Y_AXIS, yaw);
      return {
        pos: new THREE.Vector3(post.x + offset.x, offset.y, post.z + offset.z),
        target: new THREE.Vector3(post.x + targetOffset.x, targetOffset.y, post.z + targetOffset.z),
        fov: isCompact ? 40 : 36,
      };
    }
  }
  // 전체 뷰 — 앞줄 자동 AI 4마리가 한 화면에 크게 들어오는 구도
  if (isCompact) {
    return {
      pos: new THREE.Vector3(0, 3.0, 10.8),
      target: new THREE.Vector3(0, 1.9, 0.4),
      fov: 58,
    };
  }
  const baseTarget = new THREE.Vector3(0, 2.0, -0.6);
  const baseOffset = new THREE.Vector3(0, 1.75, 11.7);
  const scale = aspect >= 2.0 ? 1 : Math.min(1.6, 2.0 / Math.max(0.82, aspect));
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
  markInteraction(); // 카메라 이동 중에는 60fps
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
  if (String(next).indexOf('member:') === 0 && !posts.has(next.slice(7))) {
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
  for (const post of posts.values()) {
    const working = post.status === 'working';
    const done = post.status === 'done';
    const speed = working ? 2.4 : done ? 1.2 : 0.8;
    const phase = post.phase;
    const ease = Math.min(1, dt * 2.8);
    // 상태가 바뀌면 오라·반딧불이 확 튀지 않고 0.4초쯤 부드럽게 넘어간다
    post.workMix += ((working ? 1 : 0) - post.workMix) * ease;
    post.doneMix += ((done ? 1 : 0) - post.doneMix) * ease;
    const tw = t * (0.85 + post.workMix * 0.9) + phase;
    if (!reduce) {
      // 머리·뿔이 천천히 끄덕이고, 더듬이와 큰턱이 살랑거린다
      if (post.headGroup) {
        post.headGroup.rotation.x = Math.sin(tw * 1.05) * 0.045 - post.workMix * 0.035;
        post.headGroup.position.y = 0.55 + Math.sin(tw * 1.4) * 0.012;
      }
      if (post.body) {
        post.body.rotation.x = Math.sin(tw * 0.62) * 0.012;
      }
      if (post.antennae) {
        for (let i = 0; i < post.antennae.length; i += 1) {
          const ant = post.antennae[i];
          const dir = i === 0 ? 1 : -1;
          ant.rotation.z = Math.sin(tw * 2.2 + i * 1.3) * 0.16 * dir;
          ant.rotation.x = Math.sin(tw * 1.7 + i) * 0.1;
        }
      }
      if (post.mandibles) {
        for (const item of post.mandibles) {
          const open = 0.025 + Math.sin(tw * 1.9) * 0.028 + post.workMix * 0.07;
          item.group.rotation.y = item.side * open;
        }
      }
      // 반딧불이 도는 각도 (작업 중엔 더 빨리)
      post.secondAngle = (post.secondAngle + dt * 26 * (1 + post.workMix * 2.4 + post.doneMix * 0.8)) % 360;
    }
    // 실사 사진 딱정벌레 — 선택 시 살짝 커지고, 작업 중엔 은은하게 맥박치며 들썩인다
    if (post.photo && post.photo.sprite.visible) {
      const ph = post.photo;
      const selected = selectedId === post.id;
      const pulseScale = 1 + (selected ? 0.05 : 0) + post.workMix * 0.035 * Math.sin(t * 5.2 + phase) + post.doneMix * 0.02;
      ph.sprite.scale.set(ph.w * pulseScale, ph.h * pulseScale, 1);
      if (!reduce) {
        ph.sprite.position.y = ph.baseY + 0.02 + Math.sin(tw * 1.3) * 0.014 + post.workMix * 0.03 * Math.abs(Math.sin(t * 4.2));
        ph.sprite.material.rotation = Math.sin(tw * 0.8) * 0.013 + post.workMix * Math.sin(t * 3.1) * 0.022;
      }
      ph.sprite.material.color.setScalar(1 + post.workMix * 0.14 + post.doneMix * 0.06);
    }
    const pulse = 0.5 + 0.5 * Math.sin(t * (1.5 + speed + post.workMix * 3.6) + phase);
    post.ring.material.opacity = clamp(0.55 + 0.2 * pulse + 0.2 * post.workMix, 0, 1);
    post.ringOuter.material.opacity = 0.14 + 0.12 * pulse + 0.16 * post.workMix;
    post.floorGlow.material.opacity = 0.2 + 0.09 * pulse + 0.12 * post.workMix + 0.05 * post.doneMix;
    if (post.auraSprite) {
      post.auraSprite.material.opacity = post.workMix * (0.16 + 0.08 * pulse) + post.doneMix * (0.22 + 0.1 * pulse);
    }
    // 상태 반딧불 — 대기 중엔 거의 숨어 있다가 작업 중/답변 완료 때 밝아진다
    if (post.fireflies) {
      for (let i = 0; i < post.fireflies.length; i += 1) {
        const f = post.fireflies[i];
        const baseOp = 0.05 + post.workMix * 0.62 + post.doneMix * 0.5;
        f.sprite.material.opacity = baseOp * (0.55 + 0.45 * Math.sin(t * 2.2 + f.phase * 3));
        if (!reduce) {
          const ang = ((post.secondAngle + i * 72) * Math.PI) / 180 + f.phase * 0.3;
          const rad = f.radius * (1 + 0.12 * Math.sin(t * 0.8 + f.phase));
          f.sprite.position.set(Math.cos(ang) * rad, f.height + Math.sin(t * 1.3 + f.phase) * 0.18, Math.sin(ang) * rad * 0.75 + 0.1);
        }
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
  /* 잔잔한 물결 · 숲속 빛줄기 · 꽃가루 */
  if (waterMat && waterMat.uniforms && waterMat.uniforms.uTime) waterMat.uniforms.uTime.value = t;
  if (sunbeamMats.length) {
    for (let i = 0; i < sunbeamMats.length; i += 1) {
      const m = sunbeamMats[i];
      const base = m.userData.base || 0.36;
      const k = timePalette.current ? timePalette.current.sunbeam : 0.5;
      m.opacity = base * k * (0.86 + 0.14 * Math.sin(t * 0.45 + i * 1.7));
    }
  }
  if (pollenGroup && pollenGroup.visible && pollenBase && !reduce) {
    const attr = pollenGroup.geometry.getAttribute('position');
    const base = pollenBase.positions;
    for (let i = 0; i < pollenBase.count; i += 1) {
      const ph = pollenBase.phase[i];
      attr.array[i * 3] = base[i * 3] + Math.sin(t * 0.21 + ph * 1.3) * 0.7 + Math.sin(t * 0.07 + ph) * 0.4;
      attr.array[i * 3 + 1] = base[i * 3 + 1] + Math.sin(t * 0.33 + ph * 0.7) * 0.5;
      attr.array[i * 3 + 2] = base[i * 3 + 2] + Math.cos(t * 0.18 + ph * 1.7) * 0.6;
    }
    attr.needsUpdate = true;
  }
}

function updateLabels() {
  if (!labelsRoot) return;
  const w = viewportW;
  const h = viewportH;
  const placed = [];
  // 시간대·배경 pill 영역 (명판이 그 밑으로 들어가지 않게)
  const timeEl = document.getElementById('sceneTimeModes');
  const timeRect = timeEl ? timeEl.getBoundingClientRect() : null;
  const stageTop = stage ? stage.getBoundingClientRect().top : 0;
  const barEl = document.getElementById('topbar');
  const barH = barEl ? barEl.getBoundingClientRect().height : 0;
  const topBarLimit = Math.max(0, barH - stageTop) + 10;
  for (const post of posts.values()) {
    const btn = post.label.btn;
    _v.copy(post.labelAnchor).project(camera);
    const visible = _v.z > -1 && _v.z < 1 && Math.abs(_v.x) < 1.2 && _v.y > -1.06 && _v.y < 1.06;
    if (!visible) {
      if (btn.style.visibility !== 'hidden') btn.style.visibility = 'hidden';
      continue;
    }
    const dist = camera.position.distanceTo(post.labelAnchor);
    const opacity = clamp(1.15 - dist * 0.014, 0.6, 1).toFixed(2);
    if (btn.style.visibility === 'hidden') btn.style.visibility = 'visible';
    if (post.lastOpacity !== opacity) {
      btn.style.opacity = opacity;
      post.lastOpacity = opacity;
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
    // 마지막에 한 번 더 — 상단 바·시간 pill 아래로 내린다
    if (isCompact) {
      const limit = boxH + 110;
      if (y < limit) {
        y = limit;
        rect.top = y - boxH;
        rect.bottom = y;
      }
    } else if (y < topBarLimit + boxH) {
      y = topBarLimit + boxH;
      rect.top = y - boxH;
      rect.bottom = y;
    }
    if (timeRect) {
      const pr = { left: timeRect.left, right: timeRect.right, top: timeRect.top - stageTop, bottom: timeRect.bottom - stageTop };
      if (rect.right > pr.left - 42 && rect.left < pr.right + 6 && rect.top < pr.bottom + 6) {
        const shift = pr.bottom + 6 - rect.top;
        y += shift;
        rect.top += shift;
        rect.bottom += shift;
      }
    }
    placed.push(rect);
    const transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
    if (post.lastTransform !== transform) {
      btn.style.transform = transform;
      post.lastTransform = transform;
    }
  }
}

/* --------------------------------------------------------------------------
   성능 제어 — 모바일 판별 · 픽셀비 · 프레임 예산 · 루프 일시정지
   -------------------------------------------------------------------------- */
function isMobileViewport() {
  const w = window.innerWidth || document.documentElement.clientWidth || 0;
  if (w > 0 && w <= MOBILE_MAX_WIDTH) return true;
  // 좁은 창 + 터치 기기(태블릿 세로)도 모바일로 본다
  const coarse = coarsePointerQuery ? coarsePointerQuery.matches : false;
  return coarse && w > 0 && w <= 1024;
}

/* 모바일은 1.5배까지만 (기존 2~3배 → 픽셀 수 45~65% 감소), 데스크톱은 기존대로 2배 */
function pixelRatioCap() {
  return isMobileViewport() ? 1.5 : 2;
}

function applyPixelRatio() {
  if (!renderer) return;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, pixelRatioCap()));
}

function markInteraction() {
  lastInteractionAt = performance.now();
}

function hasWorkingPost() {
  for (const post of posts.values()) {
    if (post.status === 'working') return true;
  }
  return false;
}

/* 지금 프레임을 어느 속도로 그릴지: 카메라 이동·손 조작 → 60fps, AI 작업 중 → 30fps, 그 외 → 20fps */
function resolveFrameMode(now) {
  if (tween) return 'interactive';
  if (now - lastInteractionAt < INTERACT_HOLD_MS) return 'interactive';
  if (hasWorkingPost()) return 'working';
  return 'idle';
}

function frameIntervalFor(mode) {
  if (mode === 'interactive') return INTERACTIVE_FRAME_MS;
  if (mode === 'working') return WORKING_FRAME_MS;
  return IDLE_FRAME_MS;
}

function publishPerf() {
  const snapshot = window.__pickleOfficePerf || (window.__pickleOfficePerf = {});
  const interval = loopPaused ? 0 : frameIntervalFor(frameMode);
  snapshot.paused = loopPaused;
  snapshot.mode = loopPaused ? 'paused' : frameMode;
  snapshot.renderCount = renderCount;
  snapshot.skippedFrames = skippedFrames;
  snapshot.targetFps = loopPaused ? 0 : Math.min(60, Math.round(1000 / interval));
  snapshot.pixelRatio = renderer ? renderer.getPixelRatio() : null;
  snapshot.mobile = isMobileViewport();
  snapshot.stageVisible = heroVisible;
  snapshot.hidden = document.hidden === true;
  snapshot.shadowAutoUpdate = renderer && renderer.shadowMap ? renderer.shadowMap.autoUpdate : null;
  return snapshot;
}

function startLoop() {
  loopPaused = false;
  if (rafId) return;
  lastFrame = performance.now();
  lastRenderAt = 0;
  rafId = window.requestAnimationFrame(frame);
  publishPerf();
}

function stopLoop() {
  loopPaused = true;
  if (rafId) {
    window.cancelAnimationFrame(rafId);
    rafId = 0;
  }
  publishPerf();
}

/* 화면 밖으로 스크롤됐거나 탭이 숨겨졌으면 rAF 를 끊어 GPU·CPU 를 0으로 만든다 */
function syncLoopState() {
  if (document.hidden === true || !heroVisible) stopLoop();
  else startLoop();
}

/* --------------------------------------------------------------------------
   포인터 · 리사이즈 · 이벤트
   -------------------------------------------------------------------------- */
let pointerDownInfo = null;
let lastHoverCheck = 0;

function pickPostFromEvent(event) {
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
      markInteraction();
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
      markInteraction();
      if (tween) {
        tween = null;
        controls.enabled = true;
        controls.update();
      }
    },
    { capture: true, passive: true },
  );

  canvas.addEventListener(
    'pointermove',
    (event) => {
      if (pointerDownInfo) {
        markInteraction(); // 드래그(회전) 중은 60fps
        return;
      }
      const now = performance.now();
      if (now - lastHoverCheck < 70) return;
      lastHoverCheck = now;
      const id = pickPostFromEvent(event);
      const next = id ? 'pointer' : 'grab';
      if (canvas.style.cursor !== next) canvas.style.cursor = next;
    },
    { passive: true },
  );

  // 모바일 멀짓·스와이프 감지(OrbitControls 와 병행)
  canvas.addEventListener('touchstart', markInteraction, { passive: true });
  canvas.addEventListener('touchmove', markInteraction, { passive: true });

  const endPointer = (event) => {
    markInteraction();
    canvas.style.cursor = 'grab';
    if (!pointerDownInfo) return;
    const info = pointerDownInfo;
    pointerDownInfo = null;
    if (event.type === 'pointercancel') return;
    const moved = Math.hypot(event.clientX - info.x, event.clientY - info.y);
    const elapsed = performance.now() - info.t;
    if (moved > 6 || elapsed > 650) return;
    const id = pickPostFromEvent(event);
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
  applyPixelRatio();
  renderer.setSize(w, h, false);
  if (camera) {
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  for (const refl of [reflector, waterReflector]) {
    if (!refl) continue;
    try {
      const pr = Math.min(window.devicePixelRatio || 1, pixelRatioCap());
      const mobile = isMobileViewport();
      const quality = refl === waterReflector ? (mobile ? 0.45 : 0.7) : mobile ? 0.6 : 0.75;
      refl
        .getRenderTarget()
        .setSize(Math.max(256, Math.round(w * pr * quality)), Math.max(256, Math.round(h * pr * quality)));
    } catch (err) {
      /* ignore */
    }
  }
  const nextCompact = w / h < 0.82;
  if (nextCompact !== isCompact) {
    isCompact = nextCompact;
    layoutPosts();
    updateTableDisplay();
    // 시점 전환: 컴팩트 구도에 맞춰 현재 뷰를 다시 적용
    const pose = getPose(currentView);
    applyPoseInstant(pose);
  }
  shadowDirty = true;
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
        for (const entry of entries) {
          if (entry.target !== stage) continue;
          heroVisible = entry.isIntersecting && entry.intersectionRatio >= STAGE_VISIBLE_RATIO;
        }
        // 3D 무대가 화면 밖으로 나가면 렌더 루프를 아예 멈춘다(GPU 0%)
        syncLoopState();
      },
      { threshold: [0, STAGE_VISIBLE_RATIO, 0.15, 0.5] },
    );
    io.observe(stage);
  }

  document.addEventListener('visibilitychange', syncLoopState);
  window.addEventListener('pageshow', syncLoopState);
  window.addEventListener('pagehide', stopLoop);

  window.addEventListener(EVENT_STATE, (event) => {
    const detail = event && event.detail ? event.detail : null;
    if (detail && Array.isArray(detail.members)) applyRoster(detail.members);
  });
}

/* --------------------------------------------------------------------------
   메인 루프 · 부팅
   -------------------------------------------------------------------------- */
function frame(now) {
  if (loopPaused) {
    rafId = 0;
    return;
  }
  rafId = window.requestAnimationFrame(frame);
  if (!renderer || !scene || !camera) return;

  // 프레임 예산: 유휴 20fps · 작업 중 30fps · 조작/카메라 이동 중 60fps
  const mode = resolveFrameMode(now);
  const interval = frameIntervalFor(mode);
  if (interval > 0 && now - lastRenderAt < interval - 1) {
    skippedFrames += 1;
    return;
  }
  frameMode = mode;
  lastRenderAt = now;

  const rawDt = (now - lastFrame) / 1000;
  lastFrame = now;
  const dt = clamp(rawDt, 0.001, 0.07);
  time += dt;
  if (time - timePalette.lastCheck >= 15) {
    timePalette.lastCheck = time;
    // 서울 실제 시간이 바뀌면(자동 모드) 조명도 서서히 따라간다
    refreshSeoulClock();
  }
  stepTimePalette(dt);

  updateCameraFrame(now);
  updateSceneAnimations(dt, time);
  if (shadowDirty) {
    // 그림자 맵이 켜져 있을 때만, 씬 구성이 바뀐 직후 한 번만 다시 그린다
    if (renderer.shadowMap.enabled) renderer.shadowMap.needsUpdate = true;
    shadowDirty = false;
  }
  renderer.render(scene, camera);
  renderCount += 1;
  updateLabels();
  publishPerf();
}

function boot() {
  if (!stage || !canvas || !labelsRoot || !cameraBar) return;
  reduceMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  coarsePointerQuery = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null;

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

  applyPixelRatio();
  renderer.setSize(initW, initH, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.12;
  /* 실시간 그림자 맵은 쓰지 않는다(접지 그림자·발광은 스프라이트).
     나중에 그림자를 켜더라도 매 프레임 재래스터화하지 않도록 자동 갱신은 꺼 두고,
     씬 구성·멤버·조명이 바뀌면 shadowDirty 로 한 번만 갱신한다. */
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.enabled = true;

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
      activateView(view, { silent: Boolean(opts.silent), scroll: opts.scroll === true, instant: Boolean(opts.instant) });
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
      return Array.from(posts.values()).map((d) => ({
        id: d.id,
        status: d.status,
        workMix: Number(d.workMix.toFixed(3)),
        doneMix: Number(d.doneMix.toFixed(3)),
        spot: d.auraSprite ? Number(d.auraSprite.material.opacity.toFixed(3)) : null,
        secondDeg: Number(d.secondAngle.toFixed(1)),
      }));
    },
    refresh() {
      onResize();
    },
    getPerf() {
      return publishPerf();
    },
    setPaused(paused) {
      // 진단용: 일시정지/재개를 강제로 확인할 때만 쓴다
      if (paused) stopLoop();
      else {
        heroVisible = true;
        syncLoopState();
      }
      return publishPerf();
    },
    debug() {
      return {
        isCompact,
        view: currentView,
        viewport: [viewportW, viewportH],
        stage: stage ? [stage.clientWidth, stage.clientHeight] : null,
        aspect: camera ? camera.aspect : null,
        camera: camera ? [camera.position.x, camera.position.y, camera.position.z, camera.fov] : null,
        slots: Array.from(posts.values()).map((d) => [d.id, d.x, d.z]),
        species: Array.from(posts.values()).map((d) => [d.id, d.spec.species]),
      };
    },
  };

  clockStart = performance.now();
  lastFrame = clockStart;
  // 탭이 숨겨져 있거나 무대가 화면 밖이면 바로 멈춤(startLoop 가 rAF 시작)
  syncLoopState();

  try {
    window.dispatchEvent(new CustomEvent(EVENT_READY));
  } catch (err) {
    /* ignore */
  }
}

boot();
