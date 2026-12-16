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

const STATUS_LABEL = { idle: '대기 중', working: '작업 중', done: '답변 완료' };
const FALLBACK_COLOR = '#c8a253';
const BUILTIN_IDS = ['pickle', 'gemini', 'gpt', 'claude', 'perplexity', 'muse'];
const Y_AXIS = new THREE.Vector3(0, 1, 0);

/* 책상 배치 슬롯 — 와이드(가로) / 컴팩트(세로·모바일) */
const DESK_SLOTS_WIDE = [
  { x: -7.4, z: 1.5 },
  { x: -4.48, z: 0.85 },
  { x: -1.5, z: 0.35 },
  { x: 1.5, z: 0.35 },
  { x: 4.48, z: 0.85 },
  { x: 7.4, z: 1.5 },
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
  { x: -3.05, z: 3.0 },
  { x: 0, z: 3.0 },
  { x: 3.05, z: 3.0 },
  { x: -3.05, z: -0.5 },
  { x: 0, z: -0.5 },
  { x: 3.05, z: -0.5 },
];
const CUSTOM_SLOTS_COMPACT = [
  { x: -3.25, z: -4.0 },
  { x: 0, z: -4.0 },
  { x: 3.25, z: -4.0 },
  { x: -3.25, z: -6.3 },
  { x: 0, z: -6.3 },
  { x: 3.25, z: -6.3 },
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

function makeWindowTexture(variant) {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const g = c.getContext('2d');
  const rnd = mulberry32(9001 + variant * 131);
  const bases = ['#0a1019', '#0b1320', '#0c1422', '#0d1526', '#091019', '#0f1828', '#0a121d', '#0c1624'];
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
  const litColors = ['#ffe7ac', '#ffd27f', '#fff2d2', '#ffdf9a', '#c9dcff', '#a9c8ff', '#fff7e6', '#ffc56e', '#e8eeff', '#f5d9a1'];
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
        g.fillStyle = 'rgba(120,150,200,0.06)';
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

function makeScreenTexture(member) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 288;
  const g = c.getContext('2d');
  const color = member.color || FALLBACK_COLOR;
  const rnd = mulberry32(555 + Array.from(String(member.id)).reduce((acc, ch) => acc + ch.codePointAt(0), 0));

  const bg = g.createLinearGradient(0, 0, 512, 288);
  bg.addColorStop(0, '#06141b');
  bg.addColorStop(1, '#0b2731');
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 288);

  // 은은한 그리드
  g.strokeStyle = 'rgba(160,200,215,0.06)';
  g.lineWidth = 1;
  for (let x = 0; x <= 512; x += 32) {
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, 288);
    g.stroke();
  }
  for (let y = 0; y <= 288; y += 32) {
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(512, y);
    g.stroke();
  }

  // 헤더
  g.fillStyle = color;
  g.fillRect(22, 20, 8, 26);
  g.fillStyle = '#eaf3f1';
  g.font = '700 24px "Noto Sans KR", system-ui, sans-serif';
  g.textBaseline = 'middle';
  const nameText = String(member.name || 'AI').slice(0, 8);
  g.fillText(nameText, 40, 34);
  g.fillStyle = 'rgba(180,205,210,0.5)';
  g.font = '600 11px system-ui, sans-serif';
  g.fillText('JOINT OFFICE · LIVE', 388, 25);
  g.fillStyle = color;
  g.beginPath();
  g.arc(494, 25, 4, 0, Math.PI * 2);
  g.fill();

  // 꺾은선 차트
  g.save();
  g.strokeStyle = color;
  g.lineWidth = 3;
  g.lineJoin = 'round';
  g.shadowColor = color;
  g.shadowBlur = 10;
  g.beginPath();
  const points = 12;
  let py = 150 + rnd() * 40;
  for (let i = 0; i <= points; i += 1) {
    const px = 26 + (i / points) * 300;
    py = clamp(py + (rnd() - 0.52) * 42, 108, 200);
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.stroke();
  g.restore();
  // 차트 아래 영역 채우기
  g.save();
  const fillGrad = g.createLinearGradient(0, 108, 0, 205);
  fillGrad.addColorStop(0, 'rgba(255,255,255,0.10)');
  fillGrad.addColorStop(1, 'rgba(255,255,255,0)');
  g.globalCompositeOperation = 'source-over';
  g.restore();

  // 막대 그래프 (오른쪽)
  for (let i = 0; i < 6; i += 1) {
    const bh = 18 + rnd() * 74;
    const bx = 352 + i * 24;
    const grad = g.createLinearGradient(0, 210 - bh, 0, 210);
    grad.addColorStop(0, color);
    grad.addColorStop(1, 'rgba(255,255,255,0.08)');
    g.fillStyle = grad;
    g.fillRect(bx, 210 - bh, 14, bh);
  }

  // 하단 요약 바
  g.fillStyle = 'rgba(255,255,255,0.08)';
  g.fillRect(22, 228, 300, 40);
  g.fillStyle = color;
  g.fillRect(22, 228, 4, 40);
  g.fillStyle = 'rgba(210,230,232,0.75)';
  g.font = '500 13px "Noto Sans KR", system-ui, sans-serif';
  g.fillText(String(member.role || 'AI 비서').slice(0, 20), 36, 248);

  g.strokeStyle = 'rgba(180,220,225,0.14)';
  g.lineWidth = 2;
  g.strokeRect(1, 1, 510, 286);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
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
      uniform vec3 glowDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = d.y;
        vec3 col = mix(horizonColor, topColor, smoothstep(0.0, 0.62, h));
        col = mix(bottomColor, col, smoothstep(-0.35, 0.0, h));
        float glow = pow(max(dot(d, glowDir), 0.0), 7.0);
        col += glowColor * glow * 0.28;
        float haze = pow(1.0 - clamp(abs(h), 0.0, 1.0), 9.0);
        col += vec3(0.15, 0.09, 0.12) * haze;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
  const sky = new THREE.Mesh(geo, mat);
  sky.frustumCulled = false;
  sky.renderOrder = -10;
  scene.add(sky);
}

function buildStars() {
  const count = 520;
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
    color: 0xdfe6ff,
    size: 1.5,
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
}

function buildCity() {
  winMats = [];
  for (let v = 0; v < 8; v += 1) {
    winMats.push(new THREE.MeshBasicMaterial({ map: makeWindowTexture(v), fog: true }));
  }
  const roofMat = new THREE.MeshBasicMaterial({ color: 0x0d1522, fog: true });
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

      const mat = winMats[Math.floor(rnd() * winMats.length)];
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, baseY + h / 2, z);
      city.add(mesh);

      // 루프 슬래브
      const roof = new THREE.Mesh(new THREE.BoxGeometry(w + 0.3, 0.4, d + 0.3), roofMat);
      roof.position.set(x, topY + 0.14, z);
      city.add(roof);

      // 옥상 기계실
      if (rnd() < 0.36) {
        const mech = new THREE.Mesh(
          new THREE.BoxGeometry(w * 0.4, 0.6 + rnd() * 1.2, d * 0.4),
          roofMat,
        );
        mech.position.set(x + (rnd() - 0.5) * w * 0.2, topY + 0.8, z + (rnd() - 0.5) * d * 0.2);
        city.add(mech);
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
    costarLights.push({ halo, baseOpacity: 0.75, phase: lp.x * 0.3 });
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

  // 모니터
  const monitor = new THREE.Group();
  const frame = new THREE.Mesh(
    new THREE.BoxGeometry(1.16, 0.68, 0.045),
    new THREE.MeshStandardMaterial({ color: 0x0a1014, metalness: 0.5, roughness: 0.4 }),
  );
  frame.position.y = 1.36;
  monitor.add(frame);
  const screenTex = makeScreenTexture(member);
  const screen = new THREE.Mesh(
    new THREE.PlaneGeometry(1.08, 0.6),
    new THREE.MeshBasicMaterial({ map: screenTex, toneMapped: false }),
  );
  screen.position.set(0, 1.36, 0.026);
  monitor.add(screen);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.22, 0.05), darkMetal);
  neck.position.set(0, 0.95, -0.02);
  monitor.add(neck);
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.025, 0.2), darkMetal);
  base.position.set(0, 0.848, -0.02);
  monitor.add(base);
  monitor.position.z = -0.21;
  group.add(monitor);

  // 키보드 · 마우스
  const keyboard = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.02, 0.2),
    new THREE.MeshStandardMaterial({ color: 0x0e1519, metalness: 0.4, roughness: 0.5 }),
  );
  keyboard.position.set(-0.12, 0.85, 0.2);
  group.add(keyboard);
  const mouse = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.025, 0.14), darkMetal);
  mouse.position.set(0.43, 0.853, 0.2);
  group.add(mouse);

  // 스탠드 조명
  const lampX = 0.77;
  const lampZ = -0.24;
  const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.025, 20), goldMat);
  lampBase.position.set(lampX, 0.852, lampZ);
  group.add(lampBase);
  const lampStem = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.36, 10), goldMat);
  lampStem.position.set(lampX, 1.04, lampZ);
  group.add(lampStem);
  const lampShade = new THREE.Mesh(
    new THREE.CylinderGeometry(0.075, 0.14, 0.16, 24, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xffcf94, side: THREE.DoubleSide, toneMapped: false }),
  );
  lampShade.position.set(lampX, 1.25, lampZ);
  group.add(lampShade);
  const lampBulb = new THREE.Mesh(
    new THREE.SphereGeometry(0.04, 14, 10),
    new THREE.MeshBasicMaterial({ color: 0xfff0d0, toneMapped: false }),
  );
  lampBulb.position.set(lampX, 1.21, lampZ);
  group.add(lampBulb);
  const lampHalo = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: glowTex, color: 0xffc07a, blending: THREE.AdditiveBlending, transparent: true, opacity: 0.6, depthWrite: false, toneMapped: false }),
  );
  lampHalo.position.set(lampX, 1.24, lampZ);
  lampHalo.scale.set(0.9, 0.9, 1);
  group.add(lampHalo);
  const lampLight = new THREE.PointLight(0xffc78a, 8, 3.2, 2);
  lampLight.position.set(lampX, 1.22, lampZ + 0.1);
  group.add(lampLight);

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

  // 떠다니는 회전 글로우 코어 (오브)
  const orb = new THREE.Group();
  orb.position.set(0, 2.68, -0.08);
  const core = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.19, 2),
    new THREE.MeshBasicMaterial({ color: bright, toneMapped: false }),
  );
  orb.add(core);
  const wire = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.3, 1),
    new THREE.MeshBasicMaterial({
      color,
      wireframe: true,
      transparent: true,
      opacity: 0.6,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  orb.add(wire);
  const halo = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowTex,
      color: bright,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      toneMapped: false,
    }),
  );
  halo.scale.set(1.9, 1.9, 1);
  orb.add(halo);
  const orbitA = new THREE.Mesh(
    new THREE.TorusGeometry(0.45, 0.011, 8, 64),
    ringMat.clone(),
  );
  orbitA.material.opacity = 0.7;
  orbitA.rotation.x = Math.PI / 2.3;
  orb.add(orbitA);
  const orbitB = new THREE.Mesh(
    new THREE.TorusGeometry(0.56, 0.007, 8, 64),
    ringMat.clone(),
  );
  orbitB.material.opacity = 0.4;
  orbitB.rotation.set(Math.PI / 2, 0.4, 0.5);
  orb.add(orbitB);
  group.add(orb);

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
    activateView(`member:${member.id}`);
  });

  const desk = {
    id: member.id,
    member,
    group,
    hit,
    label,
    screenTex,
    screen,
    orb,
    orbCore: core,
    orbWire: wire,
    orbHalo: halo,
    orbRings: [orbitA, orbitB],
    ring,
    ringOuter,
    floorGlow,
    lampHalo,
    lampLight,
    chair,
    status: member.status || 'idle',
    x: 0,
    z: 0,
    yaw: 0,
    labelAnchor: new THREE.Vector3(0, 3.5, 0),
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
  if (desk.screenTex) desk.screenTex.dispose();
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
    desk.labelAnchor.set(slot.x, isCompact ? 3.35 : 3.5, slot.z);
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
      const offset = (isCompact ? new THREE.Vector3(0.3, 2.4, 4.9) : new THREE.Vector3(0.55, 2.85, 4.55)).applyAxisAngle(Y_AXIS, yaw);
      const targetOffset = new THREE.Vector3(0, 2.15, 0).applyAxisAngle(Y_AXIS, yaw);
      return {
        pos: new THREE.Vector3(desk.x + offset.x, offset.y, desk.z + offset.z),
        target: new THREE.Vector3(desk.x + targetOffset.x, targetOffset.y, desk.z + targetOffset.z),
        fov: isCompact ? 48 : 42,
      };
    }
  }
  // 전체 뷰
  if (isCompact) {
    return {
      pos: new THREE.Vector3(0, 4.2, 12.4),
      target: new THREE.Vector3(0, 1.75, -0.6),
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

function dispatchSelect(id) {
  try {
    window.dispatchEvent(new CustomEvent(EVENT_SELECT, { detail: { id: id || null } }));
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
  if (!opts.silent) dispatchSelect(selectedId);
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
  for (const desk of desks.values()) {
    const speed = desk.status === 'working' ? 2.1 : desk.status === 'done' ? 1.1 : 0.7;
    const phase = desk.phase;
    if (!reduce) {
      desk.orb.position.y = 2.68 + Math.sin(t * 1.5 * speed + phase) * 0.07;
      desk.orbCore.rotation.y += dt * 0.55 * speed;
      desk.orbCore.rotation.x += dt * 0.18 * speed;
      desk.orbWire.rotation.y -= dt * 0.42 * speed;
      desk.orbWire.rotation.x += dt * 0.26 * speed;
      desk.orbRings[0].rotation.z += dt * 0.55 * speed;
      desk.orbRings[1].rotation.z -= dt * 0.4 * speed;
      desk.chair.rotation.y = Math.sin(t * 0.35 + phase) * 0.035;
    }
    const pulse = 0.5 + 0.5 * Math.sin(t * (1.5 + speed) + phase);
    desk.orbHalo.material.opacity = 0.62 + 0.26 * pulse;
    desk.ring.material.opacity = 0.7 + 0.22 * pulse;
    desk.ringOuter.material.opacity = 0.2 + 0.12 * pulse;
    desk.floorGlow.material.opacity = 0.26 + 0.1 * pulse;
    desk.lampHalo.material.opacity = 0.5 + 0.1 * Math.sin(t * 2.2 + phase);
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
      if (btn.dataset.view !== currentView) activateView(btn.dataset.view);
      else {
        // 같은 시점을 다시 누르면 카메라를 기본 구도로 되돌린다
        flyToPose(getPose(btn.dataset.view), false);
      }
    });
  }
}

function onResize() {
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
  controls.minDistance = 2.4;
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
  viewportW = initW;
  viewportH = initH;
  onResize();

  const initial = window.__pickleOfficeSceneState;
  if (initial && Array.isArray(initial.members)) applyRoster(initial.members);

  activateView('overview', { instant: true, silent: true });

  window.PickleOfficeScene = {
    setView(view) {
      activateView(view, { silent: false });
    },
    updateRoster(members) {
      applyRoster(members);
    },
    getView() {
      return currentView;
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
    testPose(position, target, fov) {
      if (!camera || !controls) return null;
      camera.position.set(position[0], position[1], position[2]);
      controls.target.set(target[0], target[1], target[2]);
      if (typeof fov === 'number') {
        camera.fov = fov;
        camera.updateProjectionMatrix();
      }
      camera.lookAt(controls.target);
      controls.update();
      return [camera.position.toArray(), controls.target.toArray(), camera.fov];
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
