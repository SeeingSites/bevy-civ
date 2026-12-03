// Terrain tiles, map overlays and resource icons.
const { rng, between, pick, n, nextId, hexPoints, noise, sheet } = require('./lib.cjs');

// Tile frame: the hexagon sits at the bottom, leaving headroom for trees and peaks.
const TW = 192;
const TH = 224;
const CX = 96;
const CY = 140;
const R = 96;

function hexClip(cx, cy) {
  const id = nextId('c');
  return { id, def: `<clipPath id="${id}"><polygon points="${hexPoints(cx, cy, R + 1.5)}"/></clipPath>` };
}

function ground({ base, dark, light, seed, w = TW, h = TH, cx = CX, cy = CY }) {
  const clip = hexClip(cx, cy);
  return {
    clip: clip.id,
    svg:
      clip.def +
      `<polygon points="${hexPoints(cx, cy, R + 1.5)}" fill="${base}"/>` +
      noise({ w, h, freq: 0.022, octaves: 4, seed, rgb: dark, gain: 2.6, bias: -1.05, clip: clip.id }) +
      noise({ w, h, freq: 0.05, octaves: 3, seed: seed + 50, rgb: light, gain: 2.4, bias: -1.1, clip: clip.id }) +
      noise({ w, h, freq: 0.9, octaves: 1, seed: seed + 99, rgb: [0, 0, 0], gain: 0.5, bias: -0.2, clip: clip.id }),
  };
}

const rim = (cx = CX, cy = CY) =>
  `<polygon points="${hexPoints(cx, cy, R - 1)}" fill="none" stroke="rgba(18,26,10,0.2)" stroke-width="2.5"/>`;

/** Random point inside the hexagon, kept `margin` away from the rim. */
function inHex(r, margin = 14) {
  for (;;) {
    const x = between(r, CX - R, CX + R);
    const y = between(r, CY - 83, CY + 83);
    const dx = Math.abs(x - CX);
    const dy = Math.abs(y - CY);
    const lim = R - margin;
    if (dy <= lim * 0.866 && dx <= lim - dy / 1.732) return [x, y];
  }
}

function tufts(r, count, colors, clip) {
  let s = `<g clip-path="url(#${clip})" fill="none" stroke-linecap="round" stroke-width="2">`;
  for (let i = 0; i < count; i++) {
    const [x, y] = inHex(r, 10);
    const c = pick(r, colors);
    const h = between(r, 5, 9);
    s += `<path d="M${n(x - 3)},${n(y)} q1,${n(-h)} -1,${n(-h - 1)} M${n(x)},${n(y)} v${n(-h - 2)} M${n(x + 3)},${n(y)} q-1,${n(-h)} 2,${n(-h)}" stroke="${c}"/>`;
  }
  return s + '</g>';
}

function tree(x, y, s, kind, r) {
  const shade = `<ellipse cx="${n(x + 5 * s)}" cy="${n(y + 1)}" rx="${n(13 * s)}" ry="${n(5 * s)}" fill="rgba(10,25,10,0.35)"/>`;
  if (kind === 'conifer') {
    const g1 = pick(r, ['#1f5a34', '#235f3a', '#1b5230']);
    let out = shade + `<rect x="${n(x - 2 * s)}" y="${n(y - 8 * s)}" width="${n(4 * s)}" height="${n(9 * s)}" fill="#5a3d24"/>`;
    for (let i = 0; i < 3; i++) {
      const w = (15 - i * 3.5) * s;
      const by = y - (6 + i * 11) * s;
      const ty = by - 17 * s;
      out += `<path d="M${n(x - w)},${n(by)} L${n(x)},${n(ty)} L${n(x + w)},${n(by)} Z" fill="${g1}" stroke="#12331f" stroke-width="1.2" stroke-linejoin="round"/>`;
      out += `<path d="M${n(x - w)},${n(by)} L${n(x)},${n(ty)} L${n(x - w * 0.15)},${n(by)} Z" fill="rgba(140,200,120,0.28)"/>`;
    }
    return out;
  }
  const g = pick(r, ['#2f7a35', '#35853a', '#2a6f33']);
  const cy = y - 22 * s;
  return (
    shade +
    `<path d="M${n(x - 2.5 * s)},${n(y)} L${n(x - 1.5 * s)},${n(y - 14 * s)} h${n(3 * s)} L${n(x + 2.5 * s)},${n(y)} Z" fill="#5f4026"/>` +
    `<g stroke="#17401f" stroke-width="1.2"><circle cx="${n(x - 8 * s)}" cy="${n(cy + 4 * s)}" r="${n(10 * s)}" fill="${g}"/>` +
    `<circle cx="${n(x + 8 * s)}" cy="${n(cy + 3 * s)}" r="${n(10 * s)}" fill="${g}"/>` +
    `<circle cx="${n(x)}" cy="${n(cy - 5 * s)}" r="${n(12 * s)}" fill="${g}"/></g>` +
    `<circle cx="${n(x - 4 * s)}" cy="${n(cy - 8 * s)}" r="${n(6 * s)}" fill="rgba(170,225,130,0.3)"/>`
  );
}

function mound(x, y, w, h, hue) {
  const id = nextId('g');
  const [lightC, midC, darkC] = hue;
  return (
    `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="0.6"><stop offset="0" stop-color="${lightC}"/><stop offset="0.55" stop-color="${midC}"/><stop offset="1" stop-color="${darkC}"/></linearGradient>` +
    `<ellipse cx="${n(x + 6)}" cy="${n(y)}" rx="${n(w * 0.56)}" ry="${n(h * 0.22)}" fill="rgba(20,30,10,0.28)"/>` +
    `<path d="M${n(x - w / 2)},${n(y)} C${n(x - w / 2)},${n(y - h * 1.25)} ${n(x + w / 2)},${n(y - h * 1.25)} ${n(x + w / 2)},${n(y)} Z" fill="url(#${id})" stroke="rgba(30,40,15,0.55)" stroke-width="1.4"/>` +
    `<path d="M${n(x - w * 0.28)},${n(y - h * 0.55)} q${n(w * 0.12)},${n(-h * 0.3)} ${n(w * 0.3)},${n(-h * 0.3)}" fill="none" stroke="rgba(255,255,220,0.35)" stroke-width="2" stroke-linecap="round"/>`
  );
}

function peak(x, y, w, h, r) {
  const tipX = x + between(r, -0.08, 0.08) * w;
  const tipY = y - h;
  const ridgeX = tipX + w * 0.06;
  const snowY = tipY + h * 0.38;
  const lerp = (a, b, t) => a + (b - a) * t;
  const t = 0.38;
  const lx = lerp(tipX, x - w / 2, t);
  const rx = lerp(tipX, x + w / 2, t);
  const mx = lerp(tipX, ridgeX, t);
  return (
    `<ellipse cx="${n(x + 8)}" cy="${n(y)}" rx="${n(w * 0.55)}" ry="${n(h * 0.1)}" fill="rgba(15,20,25,0.3)"/>` +
    `<path d="M${n(x - w / 2)},${n(y)} L${n(tipX)},${n(tipY)} L${n(ridgeX)},${n(y)} Z" fill="#a89f92"/>` +
    `<path d="M${n(ridgeX)},${n(y)} L${n(tipX)},${n(tipY)} L${n(x + w / 2)},${n(y)} Z" fill="#6b645c"/>` +
    `<path d="M${n(x - w * 0.3)},${n(y)} L${n(x - w * 0.12)},${n(y - h * 0.42)} L${n(x - w * 0.02)},${n(y)} Z" fill="rgba(60,55,50,0.25)"/>` +
    `<path d="M${n(lx)},${n(snowY)} L${n(tipX)},${n(tipY)} L${n(mx)},${n(snowY + 4)} L${n(lerp(lx, mx, 0.66))},${n(snowY - 5)} L${n(lerp(lx, mx, 0.33))},${n(snowY + 5)} Z" fill="#f4f8fb"/>` +
    `<path d="M${n(mx)},${n(snowY + 4)} L${n(tipX)},${n(tipY)} L${n(rx)},${n(snowY)} L${n(lerp(mx, rx, 0.5))},${n(snowY + 7)} Z" fill="#c3d0dc"/>` +
    `<path d="M${n(x - w / 2)},${n(y)} L${n(tipX)},${n(tipY)} L${n(x + w / 2)},${n(y)}" fill="none" stroke="#3d3833" stroke-width="1.6" stroke-linejoin="round"/>`
  );
}

const TERRAIN_ROWS = ['grassland', 'plains', 'desert', 'forest', 'hills', 'mountain', 'water', 'tundra', 'jungle', 'marsh', 'floodplain', 'volcano'];

function terrainFrame(col, row) {
  const kind = TERRAIN_ROWS[row];
  if (kind !== 'water' && col >= 4) return '';
  const seed = row * 100 + col * 7 + 3;
  const r = rng(seed * 977 + 13);

  if (kind === 'water') {
    const g = ground({ base: '#2f6fb3', dark: [18, 52, 110], light: [110, 180, 235], seed: 700 });
    const phase = (col / 8) * Math.PI * 2;
    const wr = rng(4242);
    let waves = `<g clip-path="url(#${g.clip})" fill="none" stroke-linecap="round">`;
    for (let i = 0; i < 12; i++) {
      const [x, y] = inHex(wr, 22);
      const off = wr() * Math.PI * 2;
      const dx = 7 * Math.sin(phase + off);
      const op = 0.18 + 0.5 * (0.5 + 0.5 * Math.sin(phase + off + 1));
      const len = between(wr, 8, 13);
      waves += `<path d="M${n(x - len + dx)},${n(y)} q${n(len / 2)},-5 ${n(len)},0 t${n(len)},0" stroke="rgba(205,235,255,${n(op)})" stroke-width="2.4"/>`;
      waves += `<path d="M${n(x - len + dx)},${n(y + 4)} q${n(len / 2)},-5 ${n(len)},0 t${n(len)},0" stroke="rgba(10,40,90,${n(op * 0.5)})" stroke-width="2"/>`;
    }
    return g.svg + waves + '</g>' + `<polygon points="${hexPoints(CX, CY, R - 1)}" fill="none" stroke="rgba(8,30,70,0.2)" stroke-width="2.5"/>`;
  }

  if (kind === 'tundra') {
    // Cold, grey-green ground: lichen, low shrubs and lingering snow.
    const g = ground({ base: '#9fa592', dark: [96, 104, 88], light: [214, 220, 206], seed });
    let snow = `<g clip-path="url(#${g.clip})">`;
    for (let i = 0; i < 6; i++) {
      const [x, y] = inHex(r, 18);
      snow += `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(between(r, 9, 20))}" ry="${n(between(r, 4, 8))}" fill="rgba(246,250,255,0.75)"/>`;
    }
    snow += '</g>';
    let stones = '';
    for (let i = 0; i < 4; i++) {
      const [x, y] = inHex(r, 24);
      stones += `<ellipse cx="${n(x)}" cy="${n(y)}" rx="5" ry="3.4" fill="#7d8078" stroke="#55584f" stroke-width="1"/>`;
    }
    return g.svg + snow + tufts(r, 18, ['#6f7d5c', '#8f9a74', '#a78f62'], g.clip) + stones + rim();
  }

  if (kind === 'jungle') {
    // Dense, dark broadleaf canopy with palms.
    const g = ground({ base: '#2f6a2c', dark: [14, 54, 20], light: [90, 150, 60], seed });
    const trees = [];
    for (let i = 0; i < 22; i++) {
      const [x, y] = inHex(r, 18);
      trees.push([x, y + 6, between(r, 0.85, 1.2)]);
    }
    trees.sort((a, b) => a[1] - b[1]);
    const palm = (x, y, sc) => {
      let out = `<ellipse cx="${n(x + 4 * sc)}" cy="${n(y + 1)}" rx="${n(12 * sc)}" ry="${n(4 * sc)}" fill="rgba(5,20,5,0.4)"/>`;
      out += `<path d="M${n(x)},${n(y)} q${n(2 * sc)},${n(-10 * sc)} 0,${n(-20 * sc)}" stroke="#6b4a26" stroke-width="${n(3 * sc)}" fill="none"/>`;
      for (const a of [-150, -110, -70, -30, 10]) {
        const rad = (a * Math.PI) / 180;
        out += `<path d="M${n(x)},${n(y - 20 * sc)} q${n(Math.cos(rad) * 8 * sc)},${n(Math.sin(rad) * 8 * sc - 4)} ${n(Math.cos(rad) * 15 * sc)},${n(Math.sin(rad) * 10 * sc + 4)}" stroke="${pick(r, ['#2f8a3a', '#3fa048', '#24702e'])}" stroke-width="${n(4 * sc)}" fill="none" stroke-linecap="round"/>`;
      }
      return out;
    };
    return g.svg + tufts(r, 14, ['#1f5a22', '#3c8a34'], g.clip) + rim() + trees.map((t, i) => (i % 3 === 0 ? palm(t[0], t[1], t[2]) : tree(t[0], t[1], t[2] * 1.05, 'leafy', r))).join('');
  }

  if (kind === 'marsh') {
    // Wet ground: pools of still water among reeds.
    const g = ground({ base: '#5f7d5a', dark: [44, 70, 48], light: [140, 170, 120], seed });
    let pools = `<g clip-path="url(#${g.clip})">`;
    for (let i = 0; i < 7; i++) {
      const [x, y] = inHex(r, 16);
      const w = between(r, 10, 22);
      pools += `<ellipse cx="${n(x)}" cy="${n(y)}" rx="${n(w)}" ry="${n(w * 0.42)}" fill="#3f6f8a" stroke="#2c4f3a" stroke-width="1.5"/><ellipse cx="${n(x - w * 0.3)}" cy="${n(y - 2)}" rx="${n(w * 0.35)}" ry="${n(w * 0.12)}" fill="rgba(200,230,245,0.45)"/>`;
    }
    pools += '</g>';
    let reeds = '<g stroke-linecap="round" fill="none">';
    for (let i = 0; i < 16; i++) {
      const [x, y] = inHex(r, 14);
      const h = between(r, 10, 16);
      reeds += `<path d="M${n(x)},${n(y)} v${n(-h)} M${n(x + 3)},${n(y)} q1,${n(-h * 0.6)} 4,${n(-h * 0.9)} M${n(x - 3)},${n(y)} q-1,${n(-h * 0.6)} -4,${n(-h * 0.8)}" stroke="${pick(r, ['#6e8a3a', '#8aa04a', '#5a7030'])}" stroke-width="2"/><ellipse cx="${n(x)}" cy="${n(y - h - 2)}" rx="1.8" ry="4" fill="#6a4a2a"/>`;
    }
    reeds += '</g>';
    return g.svg + pools + tufts(r, 10, ['#4f6e3a', '#7f9a55'], g.clip) + reeds + rim();
  }

  if (kind === 'grassland') {
    const g = ground({ base: '#5c9a3e', dark: [38, 96, 34], light: [150, 200, 90], seed });
    let flowers = '';
    for (let i = 0; i < 5; i++) {
      const [x, y] = inHex(r, 20);
      flowers += `<circle cx="${n(x)}" cy="${n(y)}" r="2" fill="${pick(r, ['#f6e27a', '#ffffff', '#f2a6c0'])}"/>`;
    }
    return g.svg + tufts(r, 26, ['#3c7a2c', '#7fbd55', '#2f6a26'], g.clip) + flowers + rim();
  }

  if (kind === 'plains') {
    const g = ground({ base: '#b3a55a', dark: [128, 122, 52], light: [226, 210, 130], seed });
    let bushes = '';
    for (let i = 0; i < 3; i++) {
      const [x, y] = inHex(r, 26);
      bushes += `<ellipse cx="${n(x + 2)}" cy="${n(y + 3)}" rx="8" ry="3" fill="rgba(40,40,10,0.25)"/><circle cx="${n(x)}" cy="${n(y)}" r="5.5" fill="#7c8f3c" stroke="#4d5c22" stroke-width="1"/><circle cx="${n(x + 5)}" cy="${n(y + 1)}" r="4" fill="#8a9c45" stroke="#4d5c22" stroke-width="1"/>`;
    }
    return g.svg + tufts(r, 30, ['#8f8436', '#d9c877', '#a09040'], g.clip) + bushes + rim();
  }

  if (kind === 'desert') {
    const g = ground({ base: '#e3c886', dark: [196, 150, 84], light: [250, 236, 180], seed });
    let dunes = `<g clip-path="url(#${g.clip})" fill="none" stroke-linecap="round">`;
    for (let i = 0; i < 6; i++) {
      const [x, y] = inHex(r, 26);
      const w = between(r, 26, 44);
      dunes += `<path d="M${n(x - w)},${n(y)} q${n(w)},${n(-w * 0.45)} ${n(w * 2)},0" stroke="rgba(150,105,50,0.5)" stroke-width="3"/>`;
      dunes += `<path d="M${n(x - w)},${n(y - 3)} q${n(w)},${n(-w * 0.45)} ${n(w * 2)},0" stroke="rgba(255,246,205,0.6)" stroke-width="2"/>`;
    }
    dunes += '</g>';
    let extra = '';
    if (col % 2 === 1) {
      const [x, y] = inHex(r, 40);
      extra += `<ellipse cx="${n(x + 4)}" cy="${n(y + 1)}" rx="9" ry="3" fill="rgba(90,60,20,0.3)"/><g fill="#4f8a45" stroke="#2c5a2a" stroke-width="1.3" stroke-linejoin="round"><path d="M${n(x - 3)},${n(y)} v-22 a3,3 0 0 1 6,0 v22 Z"/><path d="M${n(x + 3)},${n(y - 9)} h5 v-7 a2.5,2.5 0 0 1 5,0 v12 h-10 Z"/><path d="M${n(x - 3)},${n(y - 6)} h-5 v-6 a2.5,2.5 0 0 0 -5,0 v11 h10 Z"/></g>`;
    }
    for (let i = 0; i < 3; i++) {
      const [x, y] = inHex(r, 22);
      extra += `<path d="M${n(x - 5)},${n(y)} l2,-5 l5,-1 l3,6 Z" fill="#a98d62" stroke="#6f5a3a" stroke-width="1"/>`;
    }
    return g.svg + dunes + extra + rim();
  }

  if (kind === 'forest') {
    const g = ground({ base: '#4a8038', dark: [26, 70, 30], light: [120, 170, 80], seed });
    const trees = [];
    for (let i = 0; i < 17; i++) {
      const [x, y] = inHex(r, 20);
      trees.push([x, y + 6, between(r, 0.8, 1.1), r() < 0.55 ? 'conifer' : 'leafy']);
    }
    trees.sort((a, b) => a[1] - b[1]);
    return g.svg + tufts(r, 10, ['#2f6a26', '#3c7a2c'], g.clip) + rim() + trees.map((t) => tree(t[0], t[1], t[2], t[3], r)).join('');
  }

  if (kind === 'hills') {
    const g = ground({ base: '#7f9a48', dark: [70, 96, 40], light: [190, 200, 110], seed });
    const hue = ['#c2cf7a', '#8ea54e', '#56702f'];
    const mounds = [];
    const spots = [
      [CX - 34, CY - 18, 74, 36],
      [CX + 36, CY - 6, 80, 40],
      [CX - 8, CY + 34, 92, 42],
      [CX + 46, CY + 44, 56, 26],
      [CX - 54, CY + 30, 50, 24],
    ];
    for (const [x, y, w, h] of spots) mounds.push([x + between(r, -8, 8), y + between(r, -6, 6), w * between(r, 0.9, 1.1), h * between(r, 0.9, 1.15)]);
    mounds.sort((a, b) => a[1] - b[1]);
    return g.svg + rim() + mounds.map((m) => mound(m[0], m[1], m[2], m[3], hue)).join('') + tufts(r, 8, ['#4d6a2a', '#a9bf63'], g.clip);
  }

  if (kind === 'floodplain') {
    // Rich silt along a desert river: dark fertile ground, green growth and old flood channels.
    const g = ground({ base: '#8f8a4a', dark: [92, 80, 40], light: [176, 182, 96], seed });
    let land = `<g clip-path="url(#${g.clip})" fill="none" stroke-linecap="round">`;
    for (let i = 0; i < 4; i++) {
      const [x, y] = inHex(r, 18);
      const w = between(r, 28, 46);
      land += `<path d="M${n(x - w)},${n(y)} q${n(w / 2)},${n(between(r, -10, 10))} ${n(w)},0 t${n(w)},0" stroke="rgba(70,120,160,0.55)" stroke-width="${n(between(r, 3, 5))}"/>`;
    }
    for (let i = 0; i < 26; i++) {
      const [x, y] = inHex(r, 16);
      land += `<path d="M${n(x)},${n(y)} v-${n(between(r, 6, 11))}" stroke="${r() < 0.5 ? '#5f8f2e' : '#87ad3e'}" stroke-width="2.2"/>`;
    }
    land += '</g>';
    return g.svg + tufts(r, 22, ['#6f9a33', '#a3bf52', '#4d7424'], g.clip) + land + rim();
  }

  if (kind === 'volcano') {
    // A smoking cone among dark peaks, lava glowing in the crater and down its flanks.
    const g = ground({ base: '#6c625a', dark: [52, 46, 42], light: [140, 128, 116], seed });
    const peaks = [[CX - 56, CY + 44, 50, 46], [CX + 58, CY + 50, 48, 44]].map(([x, y, w, h]) => [x + between(r, -5, 5), y, w, h]);
    const cx = CX + between(r, -4, 4), base = CY + 48, top = CY - 30;
    let cone = `<path d="M${n(cx - 70)},${n(base)} L${n(cx - 16)},${n(top)} L${n(cx + 16)},${n(top)} L${n(cx + 70)},${n(base)} Z" fill="#5a4f48" stroke="#2e2622" stroke-width="2.5" stroke-linejoin="round"/>`;
    cone += `<path d="M${n(cx - 16)},${n(top)} L${n(cx - 70)},${n(base)} L${n(cx - 30)},${n(base)} Z" fill="rgba(0,0,0,0.18)"/>`;
    cone += `<ellipse cx="${n(cx)}" cy="${n(top + 1)}" rx="16" ry="5" fill="#ff8a1e" stroke="#7a2a08" stroke-width="2"/>`;
    for (const dx of [-6, 5]) cone += `<path d="M${n(cx + dx)},${n(top + 4)} q${n(dx * 1.5)},20 ${n(dx * 3)},${n(between(r, 34, 48))}" fill="none" stroke="#ff6a10" stroke-width="3" stroke-linecap="round"/>`;
    let smoke = '';
    for (let i = 0; i < 4; i++) smoke += `<circle cx="${n(cx + between(r, -8, 14) + i * 4)}" cy="${n(top - 10 - i * 13)}" r="${n(7 + i * 3)}" fill="rgba(70,66,64,${n(0.6 - i * 0.1)})"/>`;
    return g.svg + rim() + peaks.map((p) => peak(p[0], p[1], p[2], p[3], r)).join('') + cone + smoke;
  }

  // mountain
  const g = ground({ base: '#8d8a78', dark: [80, 78, 66], light: [190, 186, 160], seed });
  const peaks = [
    [CX - 40, CY + 6, 74, 86],
    [CX + 34, CY + 16, 86, 104],
    [CX - 6, CY + 52, 104, 120],
    [CX + 56, CY + 52, 50, 50],
    [CX - 58, CY + 46, 48, 46],
  ].map(([x, y, w, h]) => [x + between(r, -7, 7), y + between(r, -5, 5), w * between(r, 0.92, 1.08), h * between(r, 0.9, 1.08)]);
  peaks.sort((a, b) => a[1] - b[1]);
  return g.svg + rim() + peaks.map((p) => peak(p[0], p[1], p[2], p[3], r)).join('');
}

// ---------------------------------------------------------------------------------------------
// Overlays share one hex-sized frame (192 x 168) centred on the hexagon.
const OW = 192;
const OH = 168;
const OX = 96;
const OY = 84;
const OVERLAYS = ['shore', 'border', 'farm', 'road', 'roadhub', 'hover', 'select', 'unknown', 'mine', 'dot', 'base', 'reach', 'fort'];

function overlayFrame(col) {
  const kind = OVERLAYS[col];
  const clip = hexClip(OX, OY);
  const top = OY - 83.1;
  switch (kind) {
    case 'shore': {
      const id = nextId('g');
      let foam = '';
      for (let x = 34; x < 160; x += 14) foam += `q7,${x % 28 === 6 ? 5 : -5} 14,0 `;
      return (
        clip.def +
        `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ead9a2"/><stop offset="0.45" stop-color="#e2cf93" stop-opacity="0.95"/><stop offset="0.8" stop-color="#bfe6f5" stop-opacity="0.55"/><stop offset="1" stop-color="#bfe6f5" stop-opacity="0"/></linearGradient>` +
        `<g clip-path="url(#${clip.id})"><path d="M20,${top - 4} H172 V${top + 13} q-10,9 -20,6 t-22,2 t-22,-3 t-22,3 t-22,-2 t-22,-4 Z" fill="url(#${id})" transform="translate(0,2)"/>` +
        `<path d="M34,${top + 24} ${foam}" fill="none" stroke="rgba(255,255,255,0.75)" stroke-width="2.2" stroke-linecap="round"/></g>`
      );
    }
    case 'border': {
      const id = nextId('g');
      return (
        clip.def +
        `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>` +
        `<g clip-path="url(#${clip.id})"><rect x="30" y="${top}" width="132" height="24" fill="url(#${id})"/>` +
        `<path d="M44,${top + 4.5} H148" stroke="#fff" stroke-width="6" stroke-dasharray="18 8" stroke-linecap="butt"/></g>`
      );
    }
    case 'farm': {
      const r = rng(77);
      let s = clip.def + `<g clip-path="url(#${clip.id})">`;
      const fields = [
        [40, 44, 52, 34, '#c9b04a', '#a38a2c'],
        [98, 40, 56, 30, '#8fb546', '#5f8a2a'],
        [30, 86, 50, 36, '#9cbd4e', '#688f2e'],
        [86, 78, 44, 36, '#d6bd58', '#ab8f30'],
        [136, 76, 34, 40, '#b99a3e', '#8c7426'],
        [60, 124, 74, 22, '#84ab40', '#587f26'],
      ];
      for (const [x, y, w, h, c, d] of fields) {
        s += `<g transform="skewX(-8)"><rect x="${x + 12}" y="${y}" width="${w}" height="${h}" rx="3" fill="${c}" stroke="${d}" stroke-width="1.5"/>`;
        for (let ly = y + 5; ly < y + h - 2; ly += 5) s += `<path d="M${x + 15},${ly} h${w - 6}" stroke="${d}" stroke-width="1.2" opacity="0.7"/>`;
        s += '</g>';
      }
      // farmhouse
      s += `<ellipse cx="144" cy="62" rx="16" ry="4" fill="rgba(0,0,0,0.25)"/><path d="M130,60 v-12 h22 v12 Z" fill="#d9c7a0" stroke="#5b4630" stroke-width="1.3"/><path d="M127,49 l14,-10 l14,10 Z" fill="#a4482f" stroke="#5a2418" stroke-width="1.3" stroke-linejoin="round"/><rect x="138" y="52" width="5" height="8" fill="#5b4630"/>`;
      void r;
      return s + '</g>';
    }
    case 'road':
      return (
        `<path d="M${OX},${OY + 2} C${OX + 7},${OY - 28} ${OX - 7},${OY - 54} ${OX},${top - 1}" fill="none" stroke="#5e4a30" stroke-width="19" stroke-linecap="round"/>` +
        `<path d="M${OX},${OY + 2} C${OX + 7},${OY - 28} ${OX - 7},${OY - 54} ${OX},${top - 1}" fill="none" stroke="#b79a68" stroke-width="14" stroke-linecap="round"/>` +
        `<path d="M${OX - 3},${OY + 2} C${OX + 4},${OY - 28} ${OX - 10},${OY - 54} ${OX - 3},${top - 1} M${OX + 3},${OY + 2} C${OX + 10},${OY - 28} ${OX - 4},${OY - 54} ${OX + 3},${top - 1}" fill="none" stroke="rgba(94,74,48,0.55)" stroke-width="1.5" stroke-dasharray="7 5"/>`
      );
    case 'roadhub':
      return `<circle cx="${OX}" cy="${OY}" r="11.5" fill="#b79a68" stroke="#5e4a30" stroke-width="2.5"/>`;
    case 'hover':
      return `<polygon points="${hexPoints(OX, OY, R - 5)}" fill="rgba(255,255,255,0.1)" stroke="#fff" stroke-width="4" stroke-linejoin="round"/>`;
    case 'select': {
      const id = nextId('f');
      return (
        `<filter id="${id}" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="3"/></filter>` +
        `<ellipse cx="${OX}" cy="${OY + 20}" rx="50" ry="28" fill="none" stroke="#fff" stroke-width="9" opacity="0.55" filter="url(#${id})"/>` +
        `<ellipse cx="${OX}" cy="${OY + 20}" rx="50" ry="28" fill="rgba(255,255,255,0.12)" stroke="#fff" stroke-width="4.5" stroke-dasharray="20 9"/>`
      );
    }
    case 'unknown': {
      let hatch = `<g clip-path="url(#${clip.id})" stroke="rgba(214,190,140,0.07)" stroke-width="1.5">`;
      for (let x = -160; x < 200; x += 13) hatch += `<path d="M${x},0 l168,168"/>`;
      return (
        clip.def +
        `<polygon points="${hexPoints(OX, OY, R + 1.5)}" fill="#2a251d"/>` +
        noise({ w: OW, h: OH, freq: 0.03, octaves: 4, seed: 5, rgb: [92, 76, 50], gain: 0.9, bias: -0.3, clip: clip.id }) +
        hatch +
        '</g>'
      );
    }
    case 'mine':
      return (
        `<ellipse cx="100" cy="112" rx="46" ry="10" fill="rgba(0,0,0,0.3)"/>` +
        `<path d="M54,112 C56,70 76,52 98,52 C122,52 140,72 144,112 Z" fill="#8a8172" stroke="#3f3a32" stroke-width="2"/>` +
        `<path d="M64,104 C70,74 84,62 98,60" fill="none" stroke="rgba(255,255,255,0.3)" stroke-width="3" stroke-linecap="round"/>` +
        `<path d="M80,112 V88 a18,16 0 0 1 36,0 V112 Z" fill="#17130f"/>` +
        `<g stroke="#3a2512" stroke-width="1.3" fill="#8b5a2b"><rect x="75" y="80" width="7" height="33"/><rect x="114" y="80" width="7" height="33"/><rect x="72" y="74" width="52" height="8"/></g>` +
        `<path d="M88,124 h26 M92,118 v10 M110,118 v10 M101,116 v12" stroke="#4a3520" stroke-width="2.2"/>` +
        `<path d="M132,112 l6,-9 l8,3 l4,6 Z M44,114 l5,-7 l8,2 l2,5 Z" fill="#a39988" stroke="#3f3a32" stroke-width="1.3"/>`
      );
    case 'fort':
      // A squat star-shaped earthwork with a palisade and a flag.
      return (
        `<ellipse cx="96" cy="118" rx="56" ry="12" fill="rgba(0,0,0,0.3)"/>` +
        `<path d="M40,116 L52,96 L74,92 L96,82 L118,92 L140,96 L152,116 Z" fill="#9c8c6c" stroke="#3f3a32" stroke-width="2"/>` +
        `<path d="M52,100 h88" stroke="rgba(255,255,255,0.3)" stroke-width="3"/>` +
        [58, 70, 82, 94, 106, 118, 130].map((x) => `<path d="M${x},96 v-12 l3,-4 l3,4 v12" fill="#8b5a2b" stroke="#3a2512" stroke-width="1.3"/>`).join('') +
        `<path d="M96,80 V52" stroke="#3a2512" stroke-width="2.5"/><path d="M96,52 l18,5 l-18,6 Z" fill="#c8281c" stroke="#3a2512" stroke-width="1.3"/>`
      );
    case 'dot':
      return `<circle cx="${OX}" cy="${OY}" r="11" fill="#fff" stroke="rgba(0,0,0,0.55)" stroke-width="3"/>`;
    case 'base': {
      const id = nextId('g');
      return (
        `<radialGradient id="${id}" cx="0.5" cy="0.4" r="0.6"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#bdbdbd"/></radialGradient>` +
        `<ellipse cx="${OX}" cy="${OY + 24}" rx="44" ry="23" fill="rgba(0,0,0,0.35)"/>` +
        `<ellipse cx="${OX}" cy="${OY + 20}" rx="42" ry="22" fill="url(#${id})" stroke="rgba(0,0,0,0.6)" stroke-width="2.5"/>` +
        `<ellipse cx="${OX}" cy="${OY + 20}" rx="34" ry="16.5" fill="none" stroke="rgba(255,255,255,0.7)" stroke-width="2"/>`
      );
    }
    case 'reach':
      return `<polygon points="${hexPoints(OX, OY, R - 9)}" fill="rgba(255,255,255,0.16)" stroke="rgba(255,255,255,0.75)" stroke-width="2.5" stroke-dasharray="10 7" stroke-linejoin="round"/>`;
  }
  return '';
}

// ---------------------------------------------------------------------------------------------
const RESOURCES = ['horses', 'iron', 'wine', 'spices', 'silk', 'saltpeter', 'coal', 'oil', 'rubber', 'furs', 'dyes', 'incense', 'ivory', 'gems', 'wheat', 'cattle', 'fish', 'gold', 'aluminum', 'uranium', 'whales', 'game'];

function resourceFrame(col) {
  const plate =
    `<ellipse cx="48" cy="80" rx="30" ry="8" fill="rgba(0,0,0,0.3)"/>`;
  switch (RESOURCES[col]) {
    case 'horses':
      return (
        plate +
        `<g stroke="#2b1a0e" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">` +
        `<path d="M26,78 l2,-22 M36,78 l-1,-20 M58,78 l1,-20 M68,78 l-3,-22" fill="none" stroke-width="5" stroke="#5a3418"/>` +
        `<path d="M22,48 C24,38 40,36 54,38 C62,38 66,32 68,24 L76,14 L80,22 L88,34 L82,38 L76,34 C76,46 72,58 62,60 L30,60 C24,60 21,55 22,48 Z" fill="#8b5a2b"/>` +
        `<path d="M22,48 C14,50 13,62 16,70" fill="none" stroke="#2b1a0e" stroke-width="5"/>` +
        `<path d="M66,26 C60,28 58,36 56,40" fill="none" stroke="#2b1a0e" stroke-width="5"/></g>` +
        `<circle cx="80" cy="27" r="1.8" fill="#111"/>`
      );
    case 'iron':
      return (
        plate +
        `<g stroke="#22262b" stroke-width="2" stroke-linejoin="round">` +
        `<path d="M16,78 l8,-22 l16,-8 l14,10 l4,20 Z" fill="#6c7480"/><path d="M24,56 l16,-8 l-2,16 l-12,6 Z" fill="#a9b3c0"/>` +
        `<path d="M46,80 l6,-26 l18,-6 l12,14 l-2,18 Z" fill="#58606b"/><path d="M52,54 l18,-6 l-4,16 l-12,4 Z" fill="#96a0ae"/>` +
        `<path d="M30,44 l10,-18 l14,2 l6,16 l-12,8 Z" fill="#7a838f"/><path d="M40,26 l14,2 l-8,10 Z" fill="#c9d2dd"/></g>` +
        `<path d="M62,60 l6,-3 M30,66 l5,-2" stroke="#d98a3a" stroke-width="3" stroke-linecap="round"/>`
      );
    case 'wine': {
      let grapes = '';
      const rows = [[4, 36], [5, 46], [4, 56], [3, 66], [2, 75]];
      for (const [count, y] of rows) for (let i = 0; i < count; i++) grapes += `<circle cx="${48 - (count - 1) * 5.5 + i * 11}" cy="${y}" r="6.5" fill="#6d2a86" stroke="#32113f" stroke-width="1.6"/><circle cx="${46 - (count - 1) * 5.5 + i * 11}" cy="${y - 2}" r="2" fill="rgba(255,255,255,0.45)"/>`;
      return (
        plate +
        `<path d="M48,30 C48,22 52,16 58,12" fill="none" stroke="#5a3d1c" stroke-width="3.5" stroke-linecap="round"/>` +
        `<path d="M50,24 C60,12 76,16 80,26 C70,34 58,32 50,24 Z" fill="#4f9a3a" stroke="#234d1c" stroke-width="1.8"/>` +
        grapes
      );
    }
    case 'spices':
      return (
        plate +
        `<path d="M24,80 C18,60 22,44 30,40 L66,40 C74,44 78,60 72,80 Z" fill="#c9a36a" stroke="#5b4222" stroke-width="2.2" stroke-linejoin="round"/>` +
        `<path d="M28,42 C36,34 60,34 68,42 C60,48 36,48 28,42 Z" fill="#d9541e" stroke="#7a2a0c" stroke-width="2"/>` +
        `<path d="M36,40 C42,36 54,36 60,40" fill="none" stroke="#f6b04a" stroke-width="3" stroke-linecap="round"/>` +
        `<path d="M32,58 q6,4 12,0 M50,66 q6,4 12,0" fill="none" stroke="#8d6d3c" stroke-width="2"/>` +
        `<g stroke="#5a1408" stroke-width="1.6"><path d="M70,30 C78,22 86,24 88,30 C82,34 76,34 70,30 Z" fill="#c8281c"/><path d="M12,36 C16,26 24,24 28,28 C24,34 18,38 12,36 Z" fill="#e0a02a"/></g>`
      );
    case 'silk':
      return (
        plate +
        `<g stroke="#12403f" stroke-width="2.2" stroke-linejoin="round">` +
        `<path d="M18,34 C30,28 50,40 62,34 L74,62 C62,70 42,58 28,66 Z" fill="#2aa7a0"/>` +
        `<path d="M28,66 C42,58 62,70 74,62 L78,76 C66,84 44,72 32,80 Z" fill="#1d8580"/>` +
        `<ellipse cx="68" cy="34" rx="8" ry="11" transform="rotate(-22 68 34)" fill="#e8d7b0" stroke="#5b4630"/></g>` +
        `<path d="M26,40 C38,36 52,46 62,42 M30,52 C42,48 56,58 68,52" fill="none" stroke="rgba(200,255,250,0.6)" stroke-width="2.5" stroke-linecap="round"/>`
      );
    case 'saltpeter':
      return (
        plate +
        `<g stroke="#4a4f55" stroke-width="2" stroke-linejoin="round">` +
        `<path d="M18,80 l6,-20 l10,-6 l8,10 l2,16 Z" fill="#e9edf0"/><path d="M40,80 l4,-30 l12,-10 l10,14 l2,26 Z" fill="#f7f9fa"/><path d="M62,80 l6,-22 l10,-2 l6,14 l-2,10 Z" fill="#d9dfe4"/>` +
        `<path d="M44,50 l12,-10 l-2,18 Z M24,60 l10,-6 l-2,12 Z" fill="#ffffff"/></g>` +
        `<path d="M50,30 l2,-8 M58,34 l6,-6 M40,36 l-5,-5" stroke="#f6d36a" stroke-width="2.5" stroke-linecap="round"/>`
      );
    case 'coal':
      return (
        plate +
        `<g stroke="#0c0c0e" stroke-width="2" stroke-linejoin="round">` +
        `<path d="M16,78 l6,-18 l14,-6 l10,10 l-2,16 Z" fill="#2b2d33"/><path d="M40,80 l4,-24 l16,-8 l14,12 l2,20 Z" fill="#1d1f24"/><path d="M30,50 l12,-14 l14,4 l2,14 l-14,8 Z" fill="#33363d"/></g>` +
        `<path d="M24,62 l10,-5 M46,58 l12,-6 M36,44 l8,-6 M62,66 l8,2" stroke="#8d93a0" stroke-width="2.4" stroke-linecap="round"/>`
      );
    case 'oil':
      return (
        plate +
        `<g stroke="#17181c" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">` +
        `<path d="M30,80 L44,18 h8 L66,80 M36,58 h24 M40,40 h16 M36,58 l20,-18 M60,58 l-20,-18" fill="none" stroke="#6b4a2a" stroke-width="3.5"/>` +
        `<path d="M22,82 h52" stroke-width="4"/>` +
        `<path d="M70,42 q10,14 0,22 q-10,-8 0,-22 Z" fill="#17181c"/></g>` +
        `<path d="M68,54 q-2,4 1,7" fill="none" stroke="#8d93a0" stroke-width="2" stroke-linecap="round"/>`
      );
    case 'rubber':
      return (
        plate +
        `<g stroke="#1f2f1a" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">` +
        `<path d="M42,82 L44,34 h10 L56,82 Z" fill="#7a5a3a"/>` +
        `<path d="M49,36 C24,34 18,14 30,10 C36,2 50,4 50,12 C56,2 72,6 70,16 C84,18 80,36 49,36 Z" fill="#3f8a3a"/>` +
        `<path d="M44,50 l12,6 M44,60 l12,6" stroke="#f3efe2" stroke-width="3"/>` +
        `<path d="M54,68 h14 l-2,12 h-10 Z" fill="#b9b3a4"/></g>` +
        `<path d="M56,70 h10" stroke="#f7f4ea" stroke-width="3" stroke-linecap="round"/>`
      );
    case 'furs':
      return (
        plate +
        `<path d="M48,14 C58,14 60,22 70,22 L82,18 L76,34 C80,44 78,54 84,66 L70,62 C66,74 58,80 48,82 C38,80 30,74 26,62 L12,66 C18,54 16,44 20,34 L14,18 L26,22 C36,22 38,14 48,14 Z" fill="#9a6a3c" stroke="#3d2614" stroke-width="2.4" stroke-linejoin="round"/>` +
        `<path d="M48,24 C40,36 40,60 48,72 C56,60 56,36 48,24 Z" fill="#c9a06a" stroke="none"/>` +
        `<path d="M30,36 l4,4 M62,36 l4,-4 M30,52 l5,2 M62,54 l5,-2 M42,30 l2,5 M54,30 l-2,5" stroke="#3d2614" stroke-width="2" stroke-linecap="round"/>`
      );
    case 'dyes':
      return (
        plate +
        `<g stroke="#2b1a0e" stroke-width="2.2" stroke-linejoin="round">` +
        [[26, 62, '#c8281c'], [48, 54, '#2a6fd0'], [70, 62, '#e3b341']].map(([x, y, c]) => `<path d="M${x - 14},${y} h28 l-3,20 h-22 Z" fill="#b98a5a"/><ellipse cx="${x}" cy="${y}" rx="14" ry="5.5" fill="${c}"/>`).join('') +
        `</g><path d="M40,30 q8,-14 16,0 q-8,10 -16,0 Z" fill="#7a3ab0" stroke="#2b1a0e" stroke-width="2"/><path d="M48,40 v8" stroke="#7a3ab0" stroke-width="3" stroke-linecap="round"/>`
      );
    case 'incense':
      return (
        plate +
        `<g stroke="#3a2512" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">` +
        `<path d="M30,60 h36 l-6,18 h-24 Z" fill="#c9973f"/><path d="M26,60 h44" stroke-width="4"/><path d="M38,78 l-4,6 M58,78 l4,6"/>` +
        `<path d="M36,56 q12,-12 24,0 Z" fill="#8a5a2c"/></g>` +
        `<path d="M48,44 C38,34 58,28 48,16 M40,40 C34,32 44,26 38,18 M58,42 C64,34 54,28 60,20" fill="none" stroke="rgba(235,235,240,0.9)" stroke-width="3.2" stroke-linecap="round"/>`
      );
    case 'ivory':
      return (
        plate +
        `<g stroke="#5b4a2a" stroke-width="2.2" stroke-linejoin="round">` +
        `<path d="M20,78 C16,48 30,22 56,14 C42,30 36,52 34,78 Z" fill="#f3ead2"/>` +
        `<path d="M76,78 C80,48 66,22 40,14 C54,30 60,52 62,78 Z" fill="#e6dbbd"/></g>` +
        `<path d="M26,66 C26,46 34,30 46,20" fill="none" stroke="rgba(255,255,255,0.8)" stroke-width="2.5" stroke-linecap="round"/>`
      );
    case 'gems':
      return (
        plate +
        `<g stroke="#12303a" stroke-width="2.2" stroke-linejoin="round">` +
        `<path d="M22,40 l12,-16 h28 l12,16 l-26,38 Z" fill="#35b6c9"/><path d="M22,40 h52 M34,24 l6,16 l8,-16 l8,16 l6,-16 M40,40 l8,38 l8,-38" fill="none"/>` +
        `<path d="M34,24 l6,16 h-18 Z" fill="#8fe3ee"/><path d="M40,40 l8,-16 l8,16 Z" fill="#c9f4f8"/></g>` +
        `<path d="M70,18 l3,7 l7,3 l-7,3 l-3,7 l-3,-7 l-7,-3 l7,-3 Z" fill="#fff"/>`
      );
    case 'wheat': {
      let s = plate + `<path d="M30,80 h36" stroke="#8a6a2a" stroke-width="5" stroke-linecap="round"/>`;
      for (const [x, lean] of [[36, -8], [48, 0], [60, 8]]) {
        s += `<path d="M${x},80 L${x + lean},30" stroke="#b9861f" stroke-width="3" stroke-linecap="round"/>`;
        for (let i = 0; i < 4; i++) {
          const cx = x + lean * (1 - i * 0.14);
          const cy = 30 + i * 9;
          s += `<path d="M${cx},${cy + 6} q-8,-2 -8,-10 q8,2 8,10 Z M${cx},${cy + 6} q8,-2 8,-10 q-8,2 -8,10 Z" fill="#f2c94c" stroke="#8a6a2a" stroke-width="1.6"/>`;
        }
      }
      return s + `<path d="M34,62 q14,6 28,0" fill="none" stroke="#b3261e" stroke-width="4" stroke-linecap="round"/>`;
    }
    case 'cattle':
      return (
        plate +
        `<g stroke="#2b1a0e" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">` +
        `<path d="M26,78 v-18 M36,78 v-16 M58,78 v-16 M68,78 v-18" stroke-width="5" stroke="#5a4634"/>` +
        `<path d="M18,46 C18,36 30,34 44,34 L62,34 C68,34 70,30 74,26 L84,30 L88,42 L82,46 L78,44 C78,54 74,62 64,62 L28,62 C20,62 18,54 18,46 Z" fill="#f3efe6"/>` +
        `<path d="M32,36 q10,8 4,18 q-10,0 -12,-10 Z M52,44 q8,2 10,12 q-10,2 -12,-6 Z" fill="#3a2a22" stroke="none"/>` +
        `<path d="M74,26 q-2,-8 4,-10 M82,28 q4,-6 0,-10" fill="none" stroke="#e8d7b0" stroke-width="3"/>` +
        `<path d="M18,46 q-6,6 -4,16" fill="none"/></g><circle cx="80" cy="34" r="1.6" fill="#111"/>`
      );
    case 'fish':
      return (
        `<path d="M14,56 q34,-14 68,0" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="3" stroke-linecap="round"/>` +
        `<g stroke="#12303a" stroke-width="2.2" stroke-linejoin="round">` +
        `<path d="M22,46 C36,26 62,28 72,44 L86,32 L84,58 L72,48 C62,64 36,66 22,46 Z" fill="#7fc7d9"/>` +
        `<path d="M40,34 q8,-10 16,-4 q-4,6 -16,4 Z M44,58 q6,8 14,4 q-4,-6 -14,-4 Z" fill="#4f9fb5"/></g>` +
        `<circle cx="32" cy="44" r="2.6" fill="#12303a"/><path d="M42,40 q4,6 0,12 M50,40 q4,6 0,12 M58,41 q4,5 0,10" fill="none" stroke="#12303a" stroke-width="1.6"/>`
      );
    case 'aluminum':
      // Bright ingots, stacked.
      return (
        plate +
        `<g stroke="#4a5560" stroke-width="2" stroke-linejoin="round">` +
        `<path d="M14,78 l6,-14 h30 l6,14 Z" fill="#c9d3dc"/><path d="M20,64 l4,-6 h22 l4,6 Z" fill="#eef3f7"/>` +
        `<path d="M46,78 l6,-14 h30 l6,14 Z" fill="#b8c3cd"/><path d="M52,64 l4,-6 h22 l4,6 Z" fill="#e3eaf0"/>` +
        `<path d="M30,56 l6,-14 h30 l6,14 Z" fill="#d6dee6"/><path d="M36,42 l4,-6 h22 l4,6 Z" fill="#f7fafc"/></g>` +
        `<path d="M40,46 h14 M24,68 h12 M56,68 h12" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/>`
      );
    case 'uranium':
      // Glowing ore and the trefoil.
      return (
        plate +
        `<g stroke="#1f2a12" stroke-width="2" stroke-linejoin="round">` +
        `<path d="M14,80 l8,-20 l18,-6 l14,10 l2,16 Z" fill="#4c5a2e"/><path d="M44,80 l6,-24 l18,-6 l14,12 l-2,18 Z" fill="#3f4c26"/></g>` +
        `<circle cx="30" cy="66" r="5" fill="#b6f24a"/><circle cx="62" cy="62" r="6" fill="#c8ff5c"/><circle cx="70" cy="72" r="3.5" fill="#b6f24a"/>` +
        `<circle cx="48" cy="30" r="17" fill="#f2d23c" stroke="#3a2f08" stroke-width="2"/>` +
        `<g fill="#1d1a0c"><circle cx="48" cy="30" r="3.4"/>` +
        `<path d="M48,30 L39.5,15.3 A17,17 0 0 1 56.5,15.3 Z" transform="scale(0.82) translate(10.5,6.6)"/>` +
        `<path d="M48,30 L39.5,15.3 A17,17 0 0 1 56.5,15.3 Z" transform="rotate(120 48 30) scale(0.82) translate(10.5,6.6)"/>` +
        `<path d="M48,30 L39.5,15.3 A17,17 0 0 1 56.5,15.3 Z" transform="rotate(240 48 30) scale(0.82) translate(10.5,6.6)"/></g>`
      );
    case 'whales':
      return (
        `<path d="M10,66 q20,-8 40,0 t40,0" fill="none" stroke="rgba(255,255,255,0.65)" stroke-width="3" stroke-linecap="round"/>` +
        `<g stroke="#122636" stroke-width="2.2" stroke-linejoin="round">` +
        `<path d="M14,58 C14,40 40,32 62,40 C72,44 76,52 74,58 L86,48 L88,64 L76,62 C66,70 30,72 14,58 Z" fill="#4d6f8a"/>` +
        `<path d="M22,60 C36,66 58,66 70,60 C58,70 34,70 22,60 Z" fill="#c9d8e3"/></g>` +
        `<circle cx="26" cy="50" r="2.4" fill="#122636"/>` +
        `<path d="M36,36 q-2,-10 -8,-14 M36,36 q2,-10 8,-14" fill="none" stroke="#bfe4f6" stroke-width="2.6" stroke-linecap="round"/>`
      );
    case 'game':
      // A deer.
      return (
        plate +
        `<g stroke="#2b1a0e" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round">` +
        `<path d="M30,78 l2,-18 M40,78 l0,-16 M58,78 l0,-16 M66,78 l-2,-18" fill="none" stroke="#6b4423" stroke-width="4.5"/>` +
        `<path d="M24,52 C26,42 42,40 56,42 C62,42 66,38 68,32 L74,24 L82,30 L80,38 L74,38 C74,48 70,60 60,62 L32,62 C26,62 23,58 24,52 Z" fill="#a8723c"/>` +
        `<path d="M72,24 l-4,-10 M72,24 l4,-12 M68,18 l-6,-4 M75,16 l6,-4 M78,26 l8,-8 M83,21 l4,2" fill="none" stroke="#5a3a1a" stroke-width="2.6"/></g>` +
        `<circle cx="77" cy="30" r="1.8" fill="#111"/><path d="M30,50 q10,4 20,0" fill="none" stroke="#f3e0c0" stroke-width="2"/>`
      );
    case 'gold':
      return (
        plate +
        `<g stroke="#6b4a10" stroke-width="2.2" stroke-linejoin="round">` +
        `<path d="M16,78 l8,-16 l14,-4 l8,10 l-2,10 Z" fill="#e3b341"/><path d="M44,80 l2,-20 l16,-8 l14,10 l2,18 Z" fill="#f2c94c"/><path d="M32,54 l10,-14 l14,2 l4,12 l-14,8 Z" fill="#ffd95a"/></g>` +
        `<path d="M42,40 l6,-3 M52,58 l8,-4 M24,64 l6,-2" stroke="#fff6c8" stroke-width="2.6" stroke-linecap="round"/>` +
        `<path d="M66,22 l2,6 l6,2 l-6,2 l-2,6 l-2,-6 l-6,-2 l6,-2 Z" fill="#fff"/>`
      );
  }
  return '';
}

module.exports = {
  terrain: () => sheet({ cols: 8, rows: TERRAIN_ROWS.length, fw: TW, fh: TH, draw: terrainFrame }),
  overlays: () => sheet({ cols: OVERLAYS.length, rows: 1, fw: OW, fh: OH, draw: overlayFrame }),
  resources: () => sheet({ cols: RESOURCES.length, rows: 1, fw: 96, fh: 96, draw: resourceFrame }),
};
