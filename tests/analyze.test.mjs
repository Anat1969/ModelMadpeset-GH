// בדיקות למנוע הבקרה. הרצה: node tests/analyze.test.mjs
// בודקות צורות סינתטיות שהתשובה עליהן ידועה, ואת כלי השחמט מול המידות ב-chess/dimensions.md.
import fs from "fs";
import { analyze, fit, estimate } from "../js/analyze.js";
import { advise } from "../js/advisor.js";
import { pack } from "../js/pack.js";

let fail = 0, total = 0;
const ok = (name, cond, note = "") => { total++; if (!cond) fail++; console.log(`${cond ? "עבר" : "נכשל"}: ${name}${note ? ` (${note})` : ""}`); };
const near = (a, b, e = 0.06) => Math.abs(a - b) <= e;

function readSTL(f) {
  const d = fs.readFileSync(f), n = d.readUInt32LE(80), pos = new Float32Array(n * 9);
  for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) pos[i * 9 + k] = d.readFloatLE(84 + i * 50 + 12 + k * 4);
  return pos;
}
// תיבה אטומה עם נורמלים החוצה
function box(x0, y0, z0, x1, y1, z1) {
  const v = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  return f.flatMap((t) => t.flatMap((i) => v[i]));
}
// חילוץ של מצולע בחתך XZ לאורך Y, עם שילוש באוזניים
function extrude(poly, y0, y1) {
  const idx = poly.map((_, i) => i), tris = [];
  const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const inside = (p, a, b, c) => cross(a, b, p) > 0 && cross(b, c, p) > 0 && cross(c, a, p) > 0;
  while (idx.length > 3) {
    for (let i = 0; i < idx.length; i++) {
      const ia = idx[(i + idx.length - 1) % idx.length], ib = idx[i], ic = idx[(i + 1) % idx.length];
      if (cross(poly[ia], poly[ib], poly[ic]) <= 0) continue;
      if (idx.some((k) => k !== ia && k !== ib && k !== ic && inside(poly[k], poly[ia], poly[ib], poly[ic]))) continue;
      tris.push([ia, ib, ic]); idx.splice(i, 1); break;
    }
  }
  tris.push(idx);
  const out = [], P = (i, y) => [poly[i][0], y, poly[i][1]];
  for (const [a, b, c] of tris) { out.push(...P(a, y0), ...P(b, y0), ...P(c, y0)); out.push(...P(a, y1), ...P(c, y1), ...P(b, y1)); }
  for (let i = 0; i < poly.length; i++) { const j = (i + 1) % poly.length; out.push(...P(i, y0), ...P(i, y1), ...P(j, y1)); out.push(...P(i, y0), ...P(j, y1), ...P(j, y0)); }
  return out;
}
const mesh = (...parts) => new Float32Array(parts.flat());
const ctx = { printer: { id: "x2d", name: "Bambu Lab X2D", w: 256, d: 256, h: 260 }, layerH: 0.2, infill: 0.15, bytes: 1000 };
const item = (r, id) => r.groups.flatMap((g) => g.items).find((i) => i.id === id);

// 1. קובייה: הבסיס של הכול
{
  const a = analyze(mesh(box(0, 0, 0, 20, 20, 20)));
  ok("קובייה: אטומה", a.open === 0 && a.nonManifold === 0 && a.flipped === 0);
  ok("קובייה: נפח 8,000", near(a.volume, 8000, 1), a.volume.toFixed(1));
  ok("קובייה: מגע 400 ובלי תליות", near(a.contact, 400, 0.1) && a.overhang === 0);
  ok("קובייה: חלק אחד, בלי איים", a.components.length === 1 && a.islands.count === 0);
  ok("קובייה: בלי דפנות דקות", a.thin.share === 0);
  const r = advise(a, ctx);
  ok("קובייה: מוכנה להדפסה", r.bad === 0 && r.verdict.st === "ok", r.verdict.text);
}
// 2. קובייה פתוחה: חסרה פאה
{
  const b = box(0, 0, 0, 20, 20, 20); b.splice(18, 18); // מסירים את שני המשולשים העליונים
  const a = analyze(mesh(b));
  ok("קובייה פתוחה: 4 קצוות פתוחים", a.open === 4, String(a.open));
  ok("קובייה פתוחה: נחסמת", item(advise(a, ctx), "watertight").st === "bad");
}
// 3. שולחן: פלטה על רגל. התחתית של הפלטה תלויה
{
  const a = analyze(mesh(box(8, 8, 0, 12, 12, 20), box(0, 0, 20, 20, 20, 23)));
  ok("שולחן: יש תליות", a.overhang > 300, a.overhang.toFixed(0));
  const best = advise(a, ctx).bestOrient;
  ok("שולחן: ההנחה המומלצת הפוכה", best && best.id === "z-", best && best.id);
}
// 4. חלק שמרחף באוויר, ורסיס
{
  const a = analyze(mesh(box(0, 0, 0, 10, 10, 10), box(30, 0, 5, 40, 10, 15)));
  ok("מרחף: שני חלקים, אחד באוויר", a.components.length === 2 && a.components.filter((c) => c.floating).length === 1);
  ok("מרחף: נחסם", item(advise(a, ctx), "floating").st === "bad");
}
// 5. זרוע שיורדת באוויר: גוף אחד בצורת ר' הפוכה, שהקצה שלו נמוך מהזרוע
{
  const poly = [[0, 0], [10, 0], [10, 20], [20, 20], [20, 10], [30, 10], [30, 30], [0, 30]]; // בחתך XZ, נגד כיוון השעון
  const a = analyze(mesh(extrude(poly, 0, 10)));
  ok("זרוע: גוף אחד אטום", a.open === 0 && a.components.length === 1 && a.volume > 0, `${a.open} ${a.volume.toFixed(0)}`);
  ok("זרוע: מזוהה אלמנט שמתחיל באוויר, בגובה 10", a.islands.count === 1 && near(a.islands.points[0][2], 10), JSON.stringify(a.islands));
  ok("זרוע: מופיעה בעוזר", item(advise(a, ctx), "islands").st === "warn");
}
// 6. דופן דקה: לוח של 0.5 מ"מ
{
  const a = analyze(mesh(box(0, 0, 0, 40, 0.5, 30)));
  ok("דופן דקה: מזוהה", a.thin.share > 0.5 && near(a.thin.min, 0.5, 0.02), `${(a.thin.share * 100).toFixed(0)}% ${a.thin.min}`);
  ok("דופן דקה: גבוה וצר, עלול ליפול", item(advise(a, ctx), "stability").st !== "ok");
}
// 7. גדול מהמדפסת
{
  const a = analyze(mesh(box(0, 0, 0, 300, 100, 10)));
  const it = item(advise(a, ctx), "fit");
  ok("גדול מדי: נחסם ומציע קנה מידה", it.st === "bad" && it.act?.id === "scale-fit", it.v);
}
// 8. כלי השחמט: פין ושקע מול המידות השמורות
{
  const dir = new URL("../models/chess/", import.meta.url).pathname;
  const base = analyze(readSTL(dir + "pawn-base.stl")), body = analyze(readSTL(dir + "pawn-body.stl"));
  const pin = base.shapes[0].pin, soc = body.shapes[0].socket;
  ok("חייל: פין 4.5 × 4.5", pin && near(pin.w, 4.5) && near(pin.d, 4.5), JSON.stringify(pin));
  ok("חייל: שקע 4.9 × 4.9 בעומק 6, עם צלעות", soc && near(soc.w, 4.9) && near(soc.depth, 6, 0.25) && soc.ribs, JSON.stringify(soc));
  const f = fit(pin, soc);
  ok("חייל: מרווח 0.2 לכל צד, מחזיק", near(f.clear, 0.2, 0.02) && f.st === "ok", `${f.clear} ${f.text}`);
  const rb = analyze(readSTL(dir + "rook-base.stl")).shapes[0].pin;
  ok("צריח: פין בצורת צלב (מילוי חלקי)", rb && near(rb.w, 12) && rb.fill < 0.5, JSON.stringify(rb));
  for (const f2 of fs.readdirSync(dir)) {
    const a = analyze(readSTL(dir + f2));
    if (a.open || a.nonManifold) ok(`${f2}: אטום`, false);
  }
  ok("כל 12 כלי השחמט אטומים", true);
  // שניהם באותו קובץ: החיבור נמצא לבד
  const both = new Float32Array([...readSTL(dir + "pawn-base.stl"), ...Array.from(readSTL(dir + "pawn-body.stl"), (x, i) => (i % 3 === 0 ? x + 30 : x))]);
  const j = analyze(both).joints;
  ok("בסיס וגוף בקובץ אחד: זוג אחד", j.pairs.length === 1 && near(j.pairs[0].clear, 0.2, 0.02), JSON.stringify(j.pairs[0]?.clear));
}
// 9. התאמה: רופף והדוק
{
  ok("התאמה: מרווח 0.6 רופף", fit({ w: 5, d: 5, h: 6 }, { w: 6.2, d: 6.2, depth: 6 }).st === "bad");
  ok("התאמה: בלי מרווח לא נכנס", fit({ w: 5, d: 5, h: 6 }, { w: 5, d: 5, depth: 6 }).st === "bad");
}
// 10. סידור על פלטה
{
  const r = pack([{ w: 12, d: 12, n: 16 }, { w: 24, d: 24, n: 2 }], { w: 180, d: 180 });
  ok("סידור: 18 חלקים נכנסים ל-180", r.placed.length === 18 && r.left === 0);
  const inside = r.placed.every((p) => p.x >= 15 - 1e-6 && p.y >= 15 - 1e-6 && p.x + p.w <= 165 + 1e-6 && p.y + p.d <= 165 + 1e-6);
  const clash = r.placed.some((a, i) => r.placed.some((b, k) => k > i && a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.d && b.y < a.y + a.d));
  ok("סידור: בתוך השוליים ובלי חפיפה", inside && !clash);
  ok("סידור: מדווח כמה לא נכנסו", pack([{ w: 100, d: 100, n: 5 }], { w: 180, d: 180 }).left === 4);
}
// 11. הערכה: מילוי נמוך חוסך חומר
{
  const a = analyze(mesh(box(0, 0, 0, 40, 40, 40)));
  ok("הערכה: מילוי 10% קל ממילוי 25%", estimate(a, { infill: 0.1 }).grams < estimate(a, { infill: 0.25 }).grams);
}
console.log(`\nסה"כ ${total}, נכשלו ${fail}`);
process.exit(fail ? 1 : 0);
