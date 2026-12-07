// יצירת קובצי הדפסה בדפדפן: חנוכיית בתים פרמטרית, תבליט מתמונה וצללית מתמונה.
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
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function meshToPos(man) {
  const m = man.getMesh();
  const np = m.numProp, vp = m.vertProperties, tv = m.triVerts;
  const pos = new Float32Array(tv.length * 3);
  for (let i = 0; i < tv.length; i++) {
    const o = tv[i] * np;
    pos[i * 3] = vp[o]; pos[i * 3 + 1] = vp[o + 1]; pos[i * 3 + 2] = vp[o + 2];
  }
  return pos;
}

// ---------- חנוכיית בתים ----------
// היחידות במ"מ. הפרופיל של החזית נבנה במישור (x, z), ואז מוחלץ לעומק.
// כל בית: רוחב, גובה קיר, סוג גג, והנישה שבה עומד הנר.
// הפרופורציות נמדדו מהתמונה: רוחב כולל 240 מ"מ, כ-0.26 מ"מ לפיקסל.
const HOUSES = [
  { w: 35.2, h: 62.6, roof: "shed", hr: 69.0, niche: { x0: 2.6, x1: 32.6, top: 54, shape: "rect", stairs: "left" }, candle: 25 },
  { w: 31.3, h: 58.7, roof: "flat", niche: { x0: 7.5, x1: 23.8, top: 33, shape: "rect" }, candle: 15.6,
    deco: [{ kind: "arch", x0: 9.5, x1: 15.5, z0: 38, z1: 50, through: true }] },
  { w: 26.1, h: 57.4, roof: "flat", niche: { x0: 3.4, x1: 22.7, top: 28, shape: "rect", upper: [30, 51] }, candle: 13,
    deco: [{ kind: "pit", x: 13, z: 17, r: 7, when: "upper" }, { kind: "rect", x0: 15, x1: 19.5, z0: 41, z1: 48, through: true }] },
  { w: 24.0, h: 44.0, roof: "gable", hr: 51.0, niche: { x0: 3.4, x1: 20.6, top: 40, shape: "arch" }, candle: 12 },
  { w: 17.0, h: 92.6, roof: "flat", tower: true,
    deco: [{ kind: "rect", x0: 4, x1: 13, z0: 52, z1: 88, depth: 0.55, stairs: true }, { kind: "rect", x0: 6, x1: 11, z0: 38, z1: 44, through: true },
      { kind: "rect", x0: 5, x1: 12, z0: 6, z1: 24, depth: 0.35 }] },
  { w: 26.1, h: 60.0, roof: "barrel", niche: { x0: 3, x1: 23.1, top: 36, shape: "arch", upper: [32, 58] }, candle: 13,
    deco: [{ kind: "arch", x0: 8, x1: 18, z0: 6, z1: 19, depth: 0.3, when: "upper" }] },
  { w: 25.3, h: 51.0, roof: "gable", hr: 57.4, niche: { x0: 3, x1: 22.3, top: 49, shape: "gable", stairs: "right" }, candle: 8.5 },
  { w: 28.7, h: 45.7, roof: "gable", hr: 52.0, niche: { x0: 3.2, x1: 25.5, top: 41, shape: "arch" }, candle: 14.3 },
  { w: 28.2, h: 45.7, roof: "dome", dome: { x: 18.5, r: 8.6 }, niche: { x0: 2.8, x1: 17.4, top: 31, shape: "arch" }, candle: 10.1,
    deco: [{ kind: "arch", x0: 20, x1: 25.4, z0: 8, z1: 22, depth: 0.3 }, { kind: "rect", x0: 18, x1: 24, z0: 32, z1: 39, through: true }] },
];

export const MENORAH_DEFAULTS = {
  width: 240,      // רוחב כולל, מ"מ
  depth: 38,       // עומק הבתים, מ"מ
  back: 3,         // עובי הקיר האחורי של הנישות, מ"מ
  candleD: 10,     // קוטר שקע הנר, מ"מ
  socket: 8,       // עומק שקע הנר, מ"מ
  aligned: true,   // שמונת הנרות בשורה אחת ובגובה אחד
  texture: true,   // מרקם אבן נקבובית בחזית
  stand: true,     // כיוון הדפסה: עומדת (או שוכבת על הגב)
};

function archPoly(x0, x1, z0, z1, n = 24) {
  // קשת חצי עגולה מעל מלבן: z0 תחתית, z1 קודקוד הקשת
  const r = (x1 - x0) / 2, cx = (x0 + x1) / 2, zs = Math.max(z0 + 0.1, z1 - r);
  const pts = [[x0, z0], [x1, z0], [x1, zs]];
  for (let i = 1; i < n; i++) { const a = (Math.PI * i) / n; pts.push([cx + r * Math.cos(a), zs + r * Math.sin(a)]); }
  pts.push([x0, zs]);
  return pts;
}
function rectPoly(x0, x1, z0, z1) { return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]; }
function gablePoly(x0, x1, z0, z1) {
  const eave = z1 - (x1 - x0) * 0.32;
  return [[x0, z0], [x1, z0], [x1, eave], [(x0 + x1) / 2, z1], [x0, eave]];
}
function shapePoly(shape, x0, x1, z0, z1) {
  return shape === "arch" ? archPoly(x0, x1, z0, z1) : shape === "gable" ? gablePoly(x0, x1, z0, z1) : rectPoly(x0, x1, z0, z1);
}

function housePoly(h, x) {
  const w = h.w;
  if (h.roof === "shed") return [[x, 0], [x + w, 0], [x + w, h.hr], [x + w - 2.4, h.hr], [x + w - 2.4, h.hr - 1.6], [x, h.h]];
  if (h.roof === "gable") return [[x, 0], [x + w, 0], [x + w, h.h], [x + w / 2, h.hr], [x, h.h]];
  if (h.roof === "barrel") {
    const pts = [[x, 0], [x + w, 0], [x + w, h.h]];
    const r = w / 2, n = 28, rise = 6.5;
    for (let i = 1; i < n; i++) { const a = (Math.PI * i) / n; pts.push([x + r + r * Math.cos(a), h.h + rise * Math.sin(a)]); }
    pts.push([x, h.h]);
    return pts;
  }
  return [[x, 0], [x + w, 0], [x + w, h.h], [x, h.h]];
}

// שרטוט החזית כתמונה בשחור־לבן: דוגמה לצללית, כמו שרטוט קו שמעלים
export function facadeImage(px = 900) {
  const W = HOUSES.reduce((a, h) => a + h.w, 0), H = 100, pad = 8, sc = (px - 2 * pad) / W;
  const c = document.createElement("canvas");
  c.width = px; c.height = Math.round(H * sc + 2 * pad);
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  const P = (pts) => { g.beginPath(); pts.forEach(([x, z], i) => g[i ? "lineTo" : "moveTo"](pad + x * sc, c.height - pad - z * sc)); g.closePath(); g.fill(); };
  let x = 0;
  for (const h of HOUSES) {
    g.fillStyle = "#111"; P(housePoly(h, x));
    if (h.dome) { g.beginPath(); g.ellipse(pad + (x + h.dome.x) * sc, c.height - pad - h.h * sc, h.dome.r * sc, h.dome.r * 0.85 * sc, 0, Math.PI, 2 * Math.PI); g.fill(); }
    g.fillStyle = "#fff";
    if (h.niche) P(shapePoly(h.niche.shape, x + h.niche.x0, x + h.niche.x1, 8, h.niche.top));
    for (const d of h.deco || []) if (d.kind !== "pit" && d.when !== "upper") P(d.kind === "arch" ? archPoly(x + d.x0, x + d.x1, d.z0, d.z1) : rectPoly(x + d.x0, x + d.x1, d.z0, d.z1));
    x += h.w;
  }
  return c;
}

export async function buildMenorah(params = {}, wasm) {
  wasm = wasm || (await loadManifold());
  const P = { ...MENORAH_DEFAULTS, ...params };
  const { Manifold, CrossSection } = wasm;
  const trash = [];
  const k = (o) => (trash.push(o), o);

  const s = P.width / HOUSES.reduce((a, h) => a + h.w, 0); // קנה מידה לרוחב, ביחס לפרופורציות שנמדדו
  const D = P.depth, pocket = Math.max(4, D - P.back);
  const F = Math.max(6, P.socket + 3) / s; // רצפת הנישה, ביחידות הפרופיל (לפני קנה מידה)
  const lights = [];

  // 1. הצללית: איחוד הפרופילים של כל הבתים, וכיפה על הבית האחרון
  let x = 0;
  const profiles = [];
  for (const h of HOUSES) {
    profiles.push(housePoly(h, x));
    if (h.dome) {
      const c = [];
      for (let i = 0; i < 40; i++) { const a = (2 * Math.PI * i) / 40; c.push([x + h.dome.x + h.dome.r * Math.cos(a), h.h + h.dome.r * 0.85 * Math.sin(a)]); }
      profiles.push(c);
    }
    h._x = x; x += h.w;
  }
  const outline = k(CrossSection.union(profiles.map((p) => k(new CrossSection([p])))));
  // חילוץ לאורך ציר הפרופיל השלישי, ואז סיבוב כך שהגובה הוא Z והעומק הוא Y (החזית ב-y=-D)
  let body = k(k(outline.scale([s, s])).extrude(D));

  const cutsFront = [], cutsThrough = [], adds = [];
  const prism = (poly, depthFromFront) => {
    // מנסרה שנכנסת מהחזית (z=D בציר החילוץ) פנימה לעומק נתון
    const cs = k(k(new CrossSection([poly])).scale([s, s]));
    const d = depthFromFront + 0.6;
    return k(k(cs.extrude(d)).translate([0, 0, D - depthFromFront]));
  };
  const through = (poly) => {
    const cs = k(k(new CrossSection([poly])).scale([s, s]));
    return k(k(cs.extrude(D + 2)).translate([0, 0, -1]));
  };

  for (const h of HOUSES) {
    const x0 = h._x;
    if (h.niche) {
      const n = h.niche;
      let z0 = F, z1 = n.top;
      if (!P.aligned && n.upper) { z0 = n.upper[0]; z1 = n.upper[1]; }
      cutsFront.push(prism(shapePoly(n.shape, x0 + n.x0, x0 + n.x1, z0, z1), pocket));
      lights.push({ x: (x0 + h.candle) * s, floor: z0 * s, x0: (x0 + n.x0) * s, x1: (x0 + n.x1) * s, z1: z1 * s });
      if (n.stairs) adds.push({ x0: x0 + n.x0, x1: x0 + n.x1, z0, z1, side: n.stairs });
    }
    const upperMode = !P.aligned && !!h.niche?.upper;
    for (const d of h.deco || []) {
      if (d.when === "upper" && !upperMode) continue;
      if (d.kind === "pit") {
        const sp = k(k(Manifold.sphere(d.r * s, 32)).scale([1, 1, 0.55]));
        cutsFront.push(k(sp.translate([(x0 + d.x) * s, d.z * s, D])));
        continue;
      }
      const poly = d.kind === "arch" ? archPoly(x0 + d.x0, x0 + d.x1, d.z0, d.z1) : rectPoly(x0 + d.x0, x0 + d.x1, d.z0, d.z1);
      if (d.through) cutsThrough.push(through(poly));
      else cutsFront.push(prism(poly, D * (d.depth || 0.3)));
      if (d.stairs) adds.push({ x0: x0 + d.x0, x1: x0 + d.x1, z0: d.z0, z1: d.z1, side: "tower", depth: D * d.depth });
    }
    if (h.tower) lights.push({ x: (x0 + h.w / 2) * s, floor: h.h * s, shamash: true });
  }

  body = k(body.subtract(k(Manifold.union([...cutsFront, ...cutsThrough]))));

  // 2. מדרגות בתוך הנישות: מדרגות שצמודות לקיר הצד ולחצי האחורי של הנישה
  const steps = [];
  for (const a of adds) {
    const rise = 4.2, run = 3.6;
    const span = (a.x1 - a.x0) * (a.side === "tower" ? 1 : 0.42);
    const count = Math.max(2, Math.min(9, Math.floor((a.z1 - a.z0 - 8) / rise)));
    const dep = a.side === "tower" ? a.depth : pocket;
    for (let i = 0; i < count; i++) {
      const zTop = a.z0 + rise * (i + 1);
      let sx0, sx1;
      if (a.side === "tower") { sx0 = a.x0 - 0.3; sx1 = a.x1 + 0.3; }
      else if (a.side === "left") { sx0 = a.x0 - 0.3; sx1 = a.x0 + Math.max(run, span - run * i); }
      else { sx1 = a.x1 + 0.3; sx0 = a.x1 - Math.max(run, span - run * i); }
      const yFront = a.side === "tower" ? D - dep * (0.35 + (0.6 * i) / count) : D - dep * 0.55;
      const box = k(Manifold.cube([(sx1 - sx0) * s, (zTop - a.z0 + 0.3) * s, (yFront - (D - dep - 0.3))], false));
      steps.push(k(box.translate([sx0 * s, (a.z0 - 0.3) * s, D - dep - 0.3])));
    }
  }
  if (steps.length) body = k(body.add(k(Manifold.union(steps))));

  // 3. מרקם אבן: גומות קטנות בחזית, מפוזרות באופן קבוע
  if (P.texture) {
    const r = rng(1969), pits = [], total = x * s;
    for (let i = 0; i < 170; i++) {
      const px = 1.5 + r() * (total - 3), pz = 1.5 + r() * 60 * s;
      const rad = (0.45 + r() * r() * 1.4) * s;
      pits.push(k(k(Manifold.sphere(rad, 10)).translate([px, pz, D + rad * 0.35])));
    }
    body = k(body.subtract(k(Manifold.union(pits))));
  }

  // 4. סיבוב לעולם: הגובה ל-Z, החזית ל-y שלילי
  body = k(body.rotate([90, 0, 0]));            // (x, y, e) -> (x, -e, y): החזית ב-y=-D
  // 5. שקעי הנרות: גלילים אנכיים ברצפת כל נישה, ובראש המגדל
  const sockets = [];
  const rC = P.candleD / 2;
  for (const L of lights) {
    const y = L.shamash ? -D / 2 : -D + pocket * 0.42;
    const cyl = k(Manifold.cylinder(P.socket + 0.6, rC, rC, 48));
    sockets.push(k(cyl.translate([L.x, y, L.floor - P.socket])));
  }
  body = k(body.subtract(k(Manifold.union(sockets))));

  if (!P.stand) body = k(body.rotate([-90, 0, 0])); // שוכבת על הגב: החזית למעלה

  const pos = meshToPos(body);
  const clear = lights.filter((l) => !l.shamash).map((l) => l.z1 - l.floor);
  const info = {
    minClear: +Math.min(...clear).toFixed(1), maxClear: +Math.max(...clear).toFixed(1),
    lights: lights.filter((l) => !l.shamash).length, shamash: lights.some((l) => l.shamash),
    rowHeight: P.aligned ? +(F * s).toFixed(1) : null, genus: body.genus(),
  };
  for (const o of trash) { try { o.delete(); } catch {} }
  return { pos, info };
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
