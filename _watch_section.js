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
    nick: '블루지',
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
  } else if (kind === 'dive_blue' || kind === 'dive_black') {
    const fill = kind === 'dive_blue' ? '#123a9e' : '#0a0a0c';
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
  const rows = 7;

  const pathPoint = (t, dir) => {
    const y = 0.094 + 0.070 * Math.sin((t * Math.PI) / 2);
    const z = -0.155 * (1 - Math.cos((t * Math.PI) / 2));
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
        const pad = new THREE.Mesh(new THREE.BoxGeometry(0.058 * taper, segLen * 1.02, 0.012), M.rubber);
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
        const pad = new THREE.Mesh(new THREE.BoxGeometry(0.056 * taper, segLen * 1.02, 0.011), M.leather);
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
          { w: 0.020, x: -0.024, mat: sideMat },
          { w: 0.014, x: -0.007, mat: centerMat },
          { w: 0.016, x: 0.007, mat: centerMat },
          { w: 0.020, x: 0.024, mat: sideMat },
        ];
        for (const col of cols) {
          const link = new THREE.Mesh(new THREE.BoxGeometry(col.w * taper, segLen * 0.82, 0.013), col.mat);
          link.position.copy(mid).add(new THREE.Vector3(col.x * taper, 0, 0));
          link.quaternion.copy(quat);
          g.add(link);
        }
      } else {
        // 오이스터: 가운데 넓은 링크 + 양쪽 좁은 링크
        const centerW = 0.030 * taper;
        const sideW = 0.019 * taper;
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

  const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.132, 0.132, 0.052, 48), M.velvet);
  pad.rotation.x = Math.PI / 2;
  pad.position.z = -0.030;
  pad.scale.set(1, 1, 1);
  cradle.add(pad);
  const cushion = new THREE.Mesh(new THREE.TorusGeometry(0.124, 0.046, 20, 60, Math.PI * 1.62), M.velvetTrim);
  cushion.rotation.z = (Math.PI * 1.62) / 2 + Math.PI - Math.PI / 2 - (Math.PI * 1.62) / 2;
  cushion.rotation.z = Math.PI - (Math.PI * 1.62) / 2 - Math.PI / 2 + 0.0;
  cushion.rotation.z = 4.712 - (Math.PI * 1.62) / 2 - 0.0;
  cushion.scale.set(1, 1, 0.62);
  cushion.position.z = -0.004;
  cradle.add(cushion);
  // 쿠션 안쪽 금장 링 (받침 테두리)
  const cradleRim = new THREE.Mesh(new THREE.TorusGeometry(0.142, 0.0045, 10, 64), M.gold);
  cradleRim.position.z = -0.030;
  cradle.add(cradleRim);

  // 워치
  const watch = buildRolexWatch(spec, M, env);
  watch.root.position.z = 0.030;
  cradle.add(watch.root);
  textures.push(...watch.textures);

  // 부티크 스포트라이트 (따뜻한 조명)
  const spot = new THREE.SpotLight(0xffd9a8, 26, 3.4, 0.52, 0.85, 1.4);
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

  // 책상 앞 명판
  const plaqueTex = makePlaqueTexture(spec);
  textures.push(plaqueTex);
  const plaque = new THREE.Group();
  plaque.position.set(0, 0.011, 0.40);
  plaque.rotation.x = -1.20;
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
    textures,
  };
}
