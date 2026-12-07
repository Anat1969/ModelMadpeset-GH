// חנוכיית בתים פרמטרית. כל בית נערך לבד, וכל המידות הכלליות נשלטות במחוונים.
// היחידות במ"מ. הפרופיל של החזית נבנה במישור (x, z), מוחלץ לעומק, ואז מסתובב כך ש-Z למעלה והחזית ב-y שלילי.
import { loadManifold, rng, meshToPos } from "./make.js";

// הבתים כפי שנמדדו מהתמונה: רוחב כולל 240 מ"מ, כ-0.26 מ"מ לפיקסל.
// w רוחב, h גובה קיר, roof גג, roofH הגבהת הגג, niche צורת הנישה, nw רוחב הנישה כחלק מהבית,
// nh גובה הנישה, nx הזזה של הנישה לצד (-1 עד 1), fz גובה הרצפה כשהנרות לא בשורה אחת,
// stairs מדרגות, win חלון, light נר, שמש או בלי.
export const IMAGE_HOUSES = [
  { w: 35.2, h: 62.6, roof: "shed", roofH: 6.4, niche: "rect", nw: 0.85, nh: 43, nx: 0, fz: 11, stairs: "left", win: "none", light: "candle" },
  { w: 31.3, h: 58.7, roof: "flat", roofH: 0, niche: "rect", nw: 0.52, nh: 22, nx: 0, fz: 11, stairs: "none", win: "arch", light: "candle" },
  { w: 26.1, h: 57.4, roof: "flat", roofH: 0, niche: "rect", nw: 0.74, nh: 22, nx: 0, fz: 30, stairs: "none", win: "rect", light: "candle" },
  { w: 24.0, h: 44.0, roof: "gable", roofH: 7, niche: "arch", nw: 0.72, nh: 29, nx: 0, fz: 11, stairs: "none", win: "none", light: "candle" },
  { w: 17.0, h: 92.6, roof: "flat", roofH: 0, niche: "none", nw: 0.6, nh: 20, nx: 0, fz: 11, stairs: "none", win: "slot", light: "shamash" },
  { w: 26.1, h: 60.0, roof: "barrel", roofH: 6.5, niche: "arch", nw: 0.77, nh: 25, nx: 0, fz: 32, stairs: "none", win: "none", light: "candle" },
  { w: 25.3, h: 51.0, roof: "gable", roofH: 6.4, niche: "gable", nw: 0.84, nh: 38, nx: 0, fz: 11, stairs: "right", win: "none", light: "candle" },
  { w: 28.7, h: 45.7, roof: "gable", roofH: 6.3, niche: "arch", nw: 0.78, nh: 30, nx: 0, fz: 11, stairs: "none", win: "none", light: "candle" },
  { w: 28.2, h: 45.7, roof: "dome", roofH: 7.3, niche: "arch", nw: 0.52, nh: 20, nx: -0.6, fz: 11, stairs: "none", win: "rect", light: "candle" },
];

export const MENORAH_DEFAULTS = {
  width: 240,       // רוחב כולל, מ"מ. כל הבתים גדלים יחד
  hScale: 100,      // גובה, באחוזים מהפרופורציה שבתמונה
  depth: 38,        // עומק הבתים
  back: 3,          // עובי הקיר האחורי של הנישות
  roofScale: 1,     // הגבהת כל הגגות יחד
  nicheW: 1,        // רוחב כל הנישות יחד
  nicheH: 1,        // גובה כל הנישות יחד
  plinth: 0,        // גובה בסיס מתחת לכל הבתים
  plinthOver: 3,    // כמה הבסיס בולט קדימה
  candleD: 10,      // קוטר שקע האור
  socket: 8,        // עומק שקע האור
  row: 11,          // גובה רצפת הנישות כשהנרות בשורה אחת
  aligned: true,    // שמונת הנרות בשורה אחת ובגובה אחד
  stairs: true,     // מדרגות בנישות
  windows: true,    // חלונות
  pits: 170,        // מספר הגומות במרקם האבן (0: בלי)
  pitSize: 1,       // גודל הגומות
  seed: 1969,       // פיזור הגומות
  stand: false,     // כיוון הדפסה: על הגב (מומלץ), או עומדת
  houses: IMAGE_HOUSES,
};

export const ROOFS = { flat: "שטוח", gable: "משולש", shed: "חד־צדדי", barrel: "קשת", dome: "כיפה" };
export const NICHES = { rect: "מלבן", arch: "קשת", gable: "משולש", none: "בלי" };
export const WINDOWS = { none: "בלי", rect: "מלבן", arch: "קשת", round: "עגול", slot: "חריץ ומדרגות" };
export const LIGHTS = { candle: "נר", shamash: "שמש", none: "בלי" };
export const STAIRS = { none: "בלי", left: "משמאל", right: "מימין" };

const STAIR = 0.36; // חלק הנישה שהמדרגות תופסות
const WALL = 1.6; // קיר מינימלי בין נישה לשפה, מ"מ אמיתיים

function arc(cx, cz, rx, rz, a0, a1, n) {
  const p = [];
  for (let i = 1; i < n; i++) { const a = a0 + ((a1 - a0) * i) / n; p.push([cx + rx * Math.cos(a), cz + rz * Math.sin(a)]); }
  return p;
}
function rectPoly(x0, x1, z0, z1) { return [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]; }
function archPoly(x0, x1, z0, z1) {
  const r = (x1 - x0) / 2, zs = Math.max(z0 + 0.1, z1 - r);
  return [[x0, z0], [x1, z0], [x1, zs], ...arc((x0 + x1) / 2, zs, r, z1 - zs, 0, Math.PI, 24), [x0, zs]];
}
function gablePoly(x0, x1, z0, z1) {
  const eave = Math.max(z0 + 0.1, z1 - (x1 - x0) * 0.32);
  return [[x0, z0], [x1, z0], [x1, eave], [(x0 + x1) / 2, z1], [x0, eave]];
}
function roundPoly(cx, cz, r) { return arc(cx, cz, r, r, 0, 2 * Math.PI, 33).concat([[cx + r, cz]]); }
const SHAPE = { rect: rectPoly, arch: archPoly, gable: gablePoly };

// הפרישה: איפה כל בית, כל נישה וכל חלון, ביחידות התכנון (לפני קנה מידה). משותפת לבנייה ולשרטוט.
export function layout(P) {
  const W = P.houses.reduce((a, h) => a + h.w, 0);
  const s = P.width / W, hs = s * (P.hScale / 100);
  const base = P.plinth / hs;                                   // תחתית הבתים, ביחידות תכנון
  const row = Math.max(P.row, P.plinth + P.socket + 1.5) / hs;  // רצפת השורה
  const wallU = WALL / s;
  let x = 0;
  const out = P.houses.map((h, i) => {
    const shamash = h.light === "shamash";
    const roof = shamash ? "flat" : h.roof;
    const roofH = roof === "flat" ? 0 : h.roofH * P.roofScale;
    const x0 = x, x1 = x + h.w, top = base + h.h;
    x = x1;
    // צללית הבית
    let poly;
    if (roof === "gable") poly = [[x0, base], [x1, base], [x1, top], [(x0 + x1) / 2, top + roofH], [x0, top]];
    else if (roof === "shed") poly = [[x0, base], [x1, base], [x1, top + roofH], [x1 - Math.min(2.4, h.w * 0.1), top + roofH], [x1 - Math.min(2.4, h.w * 0.1), top + roofH * 0.75], [x0, top]];
    else if (roof === "barrel") poly = [[x0, base], [x1, base], [x1, top], ...arc((x0 + x1) / 2, top, h.w / 2, roofH, 0, Math.PI, 28), [x0, top]];
    else poly = [[x0, base], [x1, base], [x1, top], [x0, top]];
    const extra = [];
    if (roof === "dome" && roofH > 0.2) {
      const r = Math.min(h.w * 0.32, roofH * 1.2), cx = x0 + h.w * 0.65;
      extra.push(arc(cx, top, r, roofH, 0, 2 * Math.PI, 40).concat([[cx + r, top]]));
    }
    // הנישה
    let niche = null;
    if (h.niche !== "none") {
      const nw = Math.min(h.w - 2 * wallU, h.w * h.nw * P.nicheW);
      const slack = (h.w - nw) / 2 - wallU;
      const cx = (x0 + x1) / 2 + Math.max(-1, Math.min(1, h.nx)) * Math.max(0, slack);
      const fz = P.aligned || shamash ? row : Math.max(base + (P.socket + 1.5) / hs, base + h.fz);
      const maxTop = top + (roof === "gable" || roof === "barrel" ? roofH * 0.5 : 0) - wallU;
      const nz1 = Math.min(maxTop, fz + h.nh * P.nicheH);
      if (nz1 - fz > 4) niche = { x0: cx - nw / 2, x1: cx + nw / 2, z0: fz, z1: nz1, shape: h.niche };
    }
    // חלון: מעל הנישה, אם יש מקום
    let win = null;
    if (P.windows && h.win !== "none") {
      const above = niche ? niche.z1 + 4 : base + h.h * 0.45;
      if (h.win === "slot") {
        const z0 = Math.max(above, base + h.h * 0.5), z1 = top - 4;
        if (z1 - z0 > 10) win = { kind: "slot", x0: x0 + h.w * 0.25, x1: x1 - h.w * 0.25, z0, z1 };
      } else {
        const ww = Math.min(7, h.w * 0.26), wh = h.win === "round" ? ww : Math.min(12, ww * 1.6);
        if (above + wh < top - 3) win = { kind: h.win, x0: (x0 + x1) / 2 - ww / 2, x1: (x0 + x1) / 2 + ww / 2, z0: above, z1: above + wh };
      }
    }
    // מקום האור: במרכז הנישה, ואם יש מדרגות, בצד השני
    let lightX = null, lightZ = null;
    const stairs = P.stairs && niche && h.stairs !== "none" ? h.stairs : "none";
    if (h.light === "candle" && niche) {
      const sw = stairs === "none" ? 0 : (niche.x1 - niche.x0) * STAIR;
      lightX = stairs === "left" ? (niche.x0 + sw + niche.x1) / 2 : stairs === "right" ? (niche.x0 + niche.x1 - sw) / 2 : (niche.x0 + niche.x1) / 2;
      lightZ = niche.z0;
    }
    if (shamash) { lightX = (x0 + x1) / 2; lightZ = top; }
    return { i, h, x0, x1, base, top, roof, roofH, poly, extra, niche, win, stairs, light: h.light, lightX, lightZ };
  });
  return { houses: out, W, s, hs, base, row };
}

export async function buildMenorah(params = {}, wasm) {
  wasm = wasm || (await loadManifold());
  const P = { ...MENORAH_DEFAULTS, ...params };
  const { Manifold, CrossSection } = wasm;
  const trash = [];
  const k = (o) => (trash.push(o), o);
  const L = layout(P);
  const { s, hs } = L;
  const D = P.depth, pocket = Math.max(4, D - P.back);
  const sc = (cs) => k(cs.scale([s, hs]));

  // 1. הצללית של כל הבתים, מוחלצת לעומק. ציר החילוץ e: החזית ב-e=D
  const outline = k(CrossSection.union(L.houses.flatMap((b) => [b.poly, ...b.extra]).map((p) => k(new CrossSection([p])))));
  let body = k(sc(outline).extrude(D));
  if (P.plinth > 0) {
    const over = P.plinthOver;
    const slab = k(Manifold.cube([L.W * s + 2 * over, P.plinth + 0.3, D + over]));
    body = k(body.add(k(slab.translate([-over, 0, 0]))));
  }

  // 2. חיתוך הנישות והחלונות
  const prism = (poly, depth) => k(k(sc(k(new CrossSection([poly]))).extrude(depth + 0.6)).translate([0, 0, D - depth]));
  const through = (poly) => k(k(sc(k(new CrossSection([poly]))).extrude(D + 2)).translate([0, 0, -1]));
  const cuts = [], steps = [];
  for (const b of L.houses) {
    if (b.niche) cuts.push(prism(SHAPE[b.niche.shape](b.niche.x0, b.niche.x1, b.niche.z0, b.niche.z1), pocket));
    const w = b.win;
    if (w) {
      if (w.kind === "slot") cuts.push(prism(rectPoly(w.x0, w.x1, w.z0, w.z1), D * 0.55));
      else if (w.kind === "round") cuts.push(through(roundPoly((w.x0 + w.x1) / 2, (w.z0 + w.z1) / 2, (w.x1 - w.x0) / 2)));
      else cuts.push(through((w.kind === "arch" ? archPoly : rectPoly)(w.x0, w.x1, w.z0, w.z1)));
    }
    // מדרגות: צמודות לקיר הצד ולחצי האחורי של הנישה, או לכל רוחב החריץ במגדל
    const stair = (x0, x1, z0, z1, side, dep, slot) => {
      const rise = 4.2 / hs, run = 3.6 / s;
      const span = (x1 - x0) * (slot ? 1 : STAIR);
      const count = Math.max(2, Math.min(12, Math.floor((z1 - z0 - 6 / hs) / rise)));
      for (let i = 0; i < count; i++) {
        let sx0, sx1;
        if (slot) { sx0 = x0 - 0.3 / s; sx1 = x1 + 0.3 / s; }
        else if (side === "left") { sx0 = x0 - 0.3 / s; sx1 = x0 + Math.max(run, span - run * i); }
        else { sx1 = x1 + 0.3 / s; sx0 = x1 - Math.max(run, span - run * i); }
        const eFront = slot ? D - dep * (0.35 + (0.6 * i) / count) : D - dep * 0.55;
        const box = k(Manifold.cube([(sx1 - sx0) * s, (rise * (i + 1) + 0.3 / hs) * hs, eFront - (D - dep - 0.3)]));
        steps.push(k(box.translate([sx0 * s, (z0 - 0.3 / hs) * hs, D - dep - 0.3])));
      }
    };
    if (b.niche && b.stairs !== "none") stair(b.niche.x0, b.niche.x1, b.niche.z0, b.niche.z1, b.stairs, pocket, false);
    if (w && w.kind === "slot") stair(w.x0, w.x1, w.z0, w.z1, "left", D * 0.55, true);
  }
  if (cuts.length) body = k(body.subtract(k(Manifold.union(cuts))));
  if (steps.length) body = k(body.add(k(Manifold.union(steps))));

  // 3. מרקם אבן: גומות בחזית, בפיזור קבוע לפי הזרע
  if (P.pits > 0) {
    const r = rng(P.seed), pits = [], total = L.W * s, hMax = Math.max(...L.houses.map((b) => b.top)) * hs;
    for (let i = 0; i < P.pits; i++) {
      const px = 1.5 + r() * (total - 3), pz = P.plinth + 1.5 + r() * (hMax - P.plinth - 3);
      const rad = (0.45 + r() * r() * 1.4) * P.pitSize;
      pits.push(k(k(Manifold.sphere(rad, 10)).translate([px, pz, D + rad * 0.35])));
    }
    body = k(body.subtract(k(Manifold.union(pits))));
  }

  // 4. לעולם: (x, y, e) -> (x, -e, y). החזית ב-y=-D, הגובה ב-Z
  body = k(body.rotate([90, 0, 0]));

  // 5. שקעי האור: גלילים אנכיים ברצפת כל נישה, ובראש בית השמש
  const rC = P.candleD / 2, sockets = [], lights = [];
  for (const b of L.houses) {
    if (b.lightX == null) continue;
    const shamash = b.light === "shamash";
    const y = shamash ? -D / 2 : -D + pocket * 0.42;
    const floor = b.lightZ * hs;
    sockets.push(k(k(Manifold.cylinder(P.socket + 0.6, rC, rC, 48)).translate([b.lightX * s, y, floor - P.socket])));
    lights.push({ house: L.houses.length - b.i, shamash, x: b.lightX * s, floor, clear: b.niche ? (b.niche.z1 - b.niche.z0) * hs : null,
      room: shamash || !b.niche ? (b.x1 - b.x0) * s : (b.niche.x1 - b.niche.x0) * s * (b.stairs === "none" ? 1 : 1 - STAIR) });
  }
  if (sockets.length) body = k(body.subtract(k(Manifold.union(sockets))));
  if (!P.stand) body = k(body.rotate([-90, 0, 0])); // על הגב: החזית למעלה

  const pos = meshToPos(body);
  for (const o of trash) { try { o.delete(); } catch {} }
  return { pos, info: review(P, L, lights), layout: L };
}

// בדיקות של העיצוב עצמו: מה שתוכנת חיתוך לא תגיד
function review(P, L, lights) {
  const out = [];
  const candles = lights.filter((l) => !l.shamash), sh = lights.filter((l) => l.shamash);
  const f = (x, d = 1) => Number(x).toLocaleString("he-IL", { maximumFractionDigits: d, minimumFractionDigits: d });
  const kosher = candles.length === 8 && sh.length === 1;
  const sameRow = new Set(candles.map((l) => l.floor.toFixed(2))).size <= 1;
  const shHigher = sh.length && candles.length ? sh[0].floor > Math.max(...candles.map((l) => l.floor)) + 5 : false;
  out.push({ st: kosher && sameRow && shHigher ? "ok" : "warn", k: "נרות ושמש", v: `${candles.length} נרות · ${sh.length ? "שמש" : "בלי שמש"}`,
    how: `חנוכייה: 8 נרות בשורה אחת ובגובה אחד, ושמש אחד בולט מהם. ${kosher ? "" : "כרגע יש " + candles.length + " נרות ו-" + sh.length + " שמשים: משנים את \"אור\" בכרטיס הבית. "}${sameRow ? "" : "הנרות בגבהים שונים: \"שורה אחת\" מיישר אותם. "}${shHigher || !sh.length ? "" : "השמש לא גבוה מהנרות. "}` });
  const tight = lights.filter((l) => l.room < P.candleD + 2 * 1.2);
  out.push({ st: tight.length ? "bad" : "ok", k: "השקע נכנס בנישה", v: tight.length ? `צר מדי בבית ${tight.map((l) => l.house).join(", ")}` : `קוטר ${f(P.candleD)} מ"מ`,
    how: "רוחב הנישה, פחות המדרגות, צריך להכיל את קוטר השקע ועוד קיר של 1.2 מ\"מ מכל צד. מתקנים בהקטנת הקוטר, בהרחבת הנישה או בביטול המדרגות." });
  const minFloor = Math.min(...lights.map((l) => l.floor));
  out.push({ st: minFloor - P.socket >= 1.5 ? "ok" : "bad", k: "רצפה מתחת לשקע", v: `${f(minFloor - P.socket)} מ"מ`,
    how: "העובי שנשאר בין תחתית השקע לשולחן. פחות מ-1.5 מ\"מ והשקע נפתח מלמטה." });
  const clears = candles.filter((l) => l.clear != null).map((l) => l.clear);
  if (clears.length) {
    const mn = Math.min(...clears), mx = Math.max(...clears);
    out.push({ st: mn < 30 ? "warn" : "ok", k: "מקום מעל הלהבה", v: `${f(mn)} עד ${f(mx)} מ"מ`,
      how: "המרחק מרצפת הנישה לתקרה. PLA מתרכך בכ-60 מעלות: להבה קרובה לתקרה תעוות אותה. הנחה זהירה: נורות LED, או גביע מתכת ונר קצר בנישות הגבוהות." });
  }
  const thin = L.houses.filter((b) => b.niche && Math.min(b.niche.x0 - b.x0, b.x1 - b.niche.x1) * L.s < WALL - 0.05).map((b) => L.houses.length - b.i);
  out.push({ st: thin.length ? "warn" : "ok", k: "קירות בין נישות", v: thin.length ? `דק בבית ${thin.join(", ")}` : `לפחות ${f(WALL)} מ"מ`,
    how: "הקיר הדק ביותר בצד של נישה. מתחת ל-1.6 מ\"מ, בערך ארבעה מעברים של חרטום 0.4, הקיר שביר." });
  return out;
}

// שרטוט החזית: תצוגה לבחירת בית, ודוגמה לצללית
export function drawFacade(canvas, params = {}, sel = -1, { ink = "#111", paper = "#fff", hi = "#ff7a1a", pad = 8, flames = true } = {}) {
  const P = { ...MENORAH_DEFAULTS, ...params };
  const L = layout(P);
  const H = Math.max(...L.houses.map((b) => b.top + b.roofH + 2));
  const g = canvas.getContext("2d"), cw = canvas.width, ch = canvas.height;
  const sc = Math.min((cw - 2 * pad) / L.W, (ch - 2 * pad) / H);
  const ox = (cw - L.W * sc) / 2, oy = ch - pad;
  const T = ([x, z]) => [ox + x * sc, oy - z * sc];
  const fill = (pts, c) => { g.fillStyle = c; g.beginPath(); pts.forEach((p, i) => g[i ? "lineTo" : "moveTo"](...T(p))); g.closePath(); g.fill(); };
  g.fillStyle = paper; g.fillRect(0, 0, cw, ch);
  if (P.plinth > 0) fill(rectPoly(-1, L.W + 1, 0, L.base), ink);
  for (const b of L.houses) {
    const c = b.i === sel ? hi : ink;
    fill(b.poly, c); b.extra.forEach((e) => fill(e, c));
    if (b.niche) fill(SHAPE[b.niche.shape](b.niche.x0, b.niche.x1, b.niche.z0, b.niche.z1), paper);
    if (b.win) {
      const w = b.win;
      fill(w.kind === "round" ? roundPoly((w.x0 + w.x1) / 2, (w.z0 + w.z1) / 2, (w.x1 - w.x0) / 2) : (w.kind === "arch" ? archPoly : rectPoly)(w.x0, w.x1, w.z0, w.z1), paper);
    }
    if (flames && b.lightX != null) {
      const [x, y] = T([b.lightX, b.lightZ]);
      g.fillStyle = b.light === "shamash" ? hi : "#f2b33d";
      g.beginPath(); g.ellipse(x, y - 5, 2.4, 4.5, 0, 0, 2 * Math.PI); g.fill();
    }
  }
  // מפת הלחיצה: גבולות כל בית בפיקסלים
  return L.houses.map((b) => [ox + b.x0 * sc, ox + b.x1 * sc]);
}

export function facadeImage(px = 900, params = {}) {
  const c = document.createElement("canvas");
  c.width = px; c.height = Math.round(px * 0.42);
  drawFacade(c, params, -1, { flames: false });
  return c;
}
