// יצירת קובצי הדפסה בדפדפן: תבליט מתמונה, צללית מתמונה, והתשתית המשותפת. החנוכייה: js/menorah.js.
// הגאומטריה נבנית ב-manifold-3d, שמבטיחה גוף אטום, ויוצאת כמערך משולשים נפרדים (x,y,z) במ"מ, Z למעלה.

const MANIFOLD_URL = "https://cdn.jsdelivr.net/npm/manifold-3d@3.5.5/";
let wasmPromise = null;

export function loadManifold(base = MANIFOLD_URL) {
  if (!wasmPromise) {
    wasmPromise = (async () => {
      const { default: Module } = await import(base + "manifold.js");
      const wasm = await Module({ locateFile: () => base + "manifold.wasm" });
      wasm.setup();
      return wasm;
    })();
  }
  return wasmPromise;
}

// מחולל מספרים קבוע, כדי שאותם פרמטרים ייתנו תמיד אותו קובץ
export function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

export function meshToPos(man) {
  const m = man.getMesh();
  const np = m.numProp, vp = m.vertProperties, tv = m.triVerts;
  const pos = new Float32Array(tv.length * 3);
  for (let i = 0; i < tv.length; i++) {
    const o = tv[i] * np;
    pos[i * 3] = vp[o]; pos[i * 3 + 1] = vp[o + 1]; pos[i * 3 + 2] = vp[o + 2];
  }
  return pos;
}

// ---------- תבליט מתמונה ----------
// כל פיקסל הופך לגובה. תבליט: בהיר גבוה. ליטופן: כהה עבה, לאור מאחור.
export const RELIEF_DEFAULTS = { width: 120, base: 0.8, height: 3.2, invert: false, res: 220, smooth: 1 };

export function imageToGray(img, maxSide) {
  const ratio = img.width / img.height;
  const w = ratio >= 1 ? maxSide : Math.max(2, Math.round(maxSide * ratio));
  const h = ratio >= 1 ? Math.max(2, Math.round(maxSide / ratio)) : maxSide;
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    const a = d[i * 4 + 3] / 255;
    gray[i] = ((0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255) * a + (1 - a);
  }
  return { w, h, gray };
}

function blur(g, w, h, r) {
  if (r < 1) return g;
  let a = Float32Array.from(g), b = new Float32Array(g.length);
  for (let pass = 0; pass < r; pass++) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h) { s += a[yy * w + xx]; n++; }
      }
      b[y * w + x] = s / n;
    }
    [a, b] = [b, a];
  }
  return a;
}

export function buildRelief({ w, h, gray }, params = {}) {
  const P = { ...RELIEF_DEFAULTS, ...params };
  const g = blur(gray, w, h, P.smooth);
  const cell = P.width / (w - 1);
  const Z = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) { const t = P.invert ? 1 - g[i] : g[i]; Z[i] = P.base + t * P.height; }
  const tris = [];
  const X = (i) => i * cell, Y = (j) => (h - 1 - j) * cell;
  const v = (i, j) => [X(i), Y(j), Z[j * w + i]];
  const push = (a, b, c) => tris.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  for (let j = 0; j < h - 1; j++) for (let i = 0; i < w - 1; i++) {
    const a = v(i, j), b = v(i + 1, j), c = v(i + 1, j + 1), d = v(i, j + 1);
    push(a, d, b); push(b, d, c);           // פני השטח, נורמל למעלה
  }
  // קירות ותחתית: כל קצה בשפה מחובר לתחתית ב-z=0
  const edge = [];
  for (let i = 0; i < w - 1; i++) edge.push([i, 0, i + 1, 0]);
  for (let j = 0; j < h - 1; j++) edge.push([w - 1, j, w - 1, j + 1]);
  for (let i = w - 1; i > 0; i--) edge.push([i, h - 1, i - 1, h - 1]);
  for (let j = h - 1; j > 0; j--) edge.push([0, j, 0, j - 1]);
  for (const [i0, j0, i1, j1] of edge) {
    const a = v(i0, j0), b = v(i1, j1), a0 = [a[0], a[1], 0], b0 = [b[0], b[1], 0];
    push(a, b, b0); push(a, b0, a0);
  }
  // התחתית: מניפה מהמרכז, דרך כל נקודות השפה, כדי שכל קצה יתאים לקיר
  const cx = X(0) + (w - 1) * cell / 2, cy = (h - 1) * cell / 2, ctr = [cx, cy, 0];
  for (const [i0, j0, i1, j1] of edge) push(ctr, [X(i0), Y(j0), 0], [X(i1), Y(j1), 0]);
  return new Float32Array(tris);
}

// ---------- צללית מתמונה ----------
// סף בהירות קובע מה הצורה. הצורה מוחלקת ומוחלצת לגובה, על בסיס או בלעדיו.
export const SIL_DEFAULTS = { width: 140, height: 6, threshold: 0.5, invert: false, res: 260, smooth: 0.6, base: 0 };

export async function buildSilhouette({ w, h, gray }, params = {}, wasm) {
  wasm = wasm || (await loadManifold());
  const P = { ...SIL_DEFAULTS, ...params };
  const { CrossSection, Manifold } = wasm;
  const trash = [];
  const k = (o) => (trash.push(o), o);
  const cell = P.width / w;
  const rects = [];
  for (let y = 0; y < h; y++) {
    let start = -1;
    for (let x = 0; x <= w; x++) {
      const on = x < w && ((gray[y * w + x] < P.threshold) !== P.invert);
      if (on && start < 0) start = x;
      if (!on && start >= 0) {
        const z0 = (h - 1 - y) * cell, x0 = start * cell, x1 = x * cell;
        rects.push([[x0, z0], [x1, z0], [x1, z0 + cell], [x0, z0 + cell]]);
        start = -1;
      }
    }
  }
  if (!rects.length) throw new Error("לא נמצאה צורה בסף הזה. נסי להזיז את הסף או להפוך");
  let cs = k(new CrossSection(rects, "Positive"));
  const r = Math.max(0.01, P.smooth * cell * 1.5);
  cs = k(k(k(cs.offset(r, "Round", 2, 24)).offset(-2 * r, "Round", 2, 24)).offset(r, "Round", 2, 24));
  cs = k(cs.simplify(cell * 0.08));
  // מחיקת איים זעירים, פחות מ-2 מ"מ רבועים, שלא יודפסו
  const parts = cs.decompose().map(k).filter((p) => p.area() > 2);
  if (!parts.length) throw new Error("הצורה קטנה מדי להדפסה");
  cs = k(CrossSection.compose(parts));
  let m = k(cs.extrude(P.height));
  if (P.base > 0) {
    const bb = cs.bounds();
    const pad = 3;
    const plate = k(k(Manifold.cube([bb.max[0] - bb.min[0] + 2 * pad, bb.max[1] - bb.min[1] + 2 * pad, P.base])).translate([bb.min[0] - pad, bb.min[1] - pad, 0]));
    m = k(k(m.translate([0, 0, P.base - 0.01])).add(plate));
  }
  const pos = meshToPos(m);
  const info = { parts: parts.length, area: cs.area() };
  for (const o of trash) { try { o && o.delete(); } catch {} }
  return { pos, info };
}

// ---------- STL בינארי ----------
export function toSTL(pos, title = "madpeset") {
  const n = pos.length / 9;
  const buf = new ArrayBuffer(84 + n * 50);
  const dv = new DataView(buf);
  const head = new TextEncoder().encode(title.replace(/[^\x20-\x7e]/g, "").slice(0, 79) || "madpeset");
  new Uint8Array(buf, 0, 80).set(head);
  dv.setUint32(80, n, true);
  let o = 84;
  for (let t = 0; t < n; t++) {
    const i = t * 9;
    const ux = pos[i + 3] - pos[i], uy = pos[i + 4] - pos[i + 1], uz = pos[i + 5] - pos[i + 2];
    const vx = pos[i + 6] - pos[i], vy = pos[i + 7] - pos[i + 1], vz = pos[i + 8] - pos[i + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    dv.setFloat32(o, nx / l, true); dv.setFloat32(o + 4, ny / l, true); dv.setFloat32(o + 8, nz / l, true);
    for (let q = 0; q < 9; q++) dv.setFloat32(o + 12 + q * 4, pos[i + q], true);
    dv.setUint16(o + 48, 0, true);
    o += 50;
  }
  return buf;
}
