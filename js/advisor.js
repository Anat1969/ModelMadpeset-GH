// עוזר הבדיקות: הופך את מדידות הרשת (analyze.js) לתשובות על חמש שאלות, עם מה לעשות בכל אחת.
// הספים הם כללי אצבע מקובלים להדפסת FDM ב-PLA בנחיר 0.4. הם הערכה, לא תוצאה של תוכנת חיתוך.
import { estimate, fit, F_OVERHANG, F_THIN, F_STAIR } from "./analyze.js";

const num = (x, d = 1) => Number(x).toLocaleString("he-IL", { maximumFractionDigits: d, minimumFractionDigits: d });
const int = (x) => Math.round(x).toLocaleString("he-IL");
const mins = (h) => (h < 1 ? `${int(h * 60)} דקות` : `${num(h)} שעות`);

export const GROUPS = [
  { id: "valid", title: "יודפס בכלל?", sub: "הקובץ תקין ונכנס למדפסת" },
  { id: "risk", title: "יחזיק עד הסוף?", sub: "תקלות שצפויות באמצע ההדפסה" },
  { id: "save", title: "כמה זמן וחומר?", sub: "ואיפה אפשר לחסוך" },
  { id: "finish", title: "איך זה ייראה?", sub: "רמת הגימור של המשטחים" },
  { id: "join", title: "איך זה יתחבר?", sub: "חלקים, פינים ושקעים" },
];

export function advise(a, ctx) {
  const p = ctx.printer, s = a.size, L = ctx.layerH, infill = ctx.infill;
  const g = Object.fromEntries(GROUPS.map((x) => [x.id, []]));
  const comps = (a.components || []).filter((c) => !c.dust);
  const real = comps.length ? comps : [{ contact: a.contact, size: s, slender: 0, tips: false, floating: false, cmin: [0, 0], cmax: [0, 0], id: 0 }];

  // ---------- 1. יודפס בכלל? ----------
  const fitA = s[0] <= p.w && s[1] <= p.d, fitB = s[1] <= p.w && s[0] <= p.d, fitH = s[2] <= p.h;
  const fits = (fitA || fitB) && fitH;
  const scale = Math.floor(100 * Math.min(Math.max(p.w, p.d) / Math.max(s[0], s[1]), Math.min(p.w, p.d) / Math.min(s[0], s[1]), p.h / s[2]));
  const dims = `${num(s[0])} × ${num(s[1])} × ${num(s[2])} מ"מ`;
  const dual = p.dualW && Math.max(s[0], s[1]) > p.dualW ? ` בהדפסה בשני נחירים הרוחב יורד ל-${p.dualW} מ"מ, והמודל רחב ממנו.` : "";
  g.valid.push({
    id: "fit", st: fits ? "ok" : "bad", k: "מידות מול המדפסת", v: dims,
    why: fits ? (fitA ? `נכנס ל-${p.name}.` : `נכנס ל-${p.name} רק בסיבוב של 90°.`) + dual : `גדול מ-${p.name} (${p.w} × ${p.d} × ${p.h}). מקטינים ל-${scale}% או מחלקים לחלקים.`,
    how: "התיבה החוסמת של המודל מול נפח הבנייה של המדפסת שנבחרה.",
    act: fits ? (fitA ? null : { id: "rot", arg: "z", label: "סיבוב 90°" }) : { id: "scale-fit", arg: scale, label: `הקטנה ל-${scale}%` },
  });
  const watertight = a.open === 0 && a.nonManifold === 0;
  g.valid.push({
    id: "watertight", st: watertight ? "ok" : "bad", k: "אטימות", v: watertight ? "אטום" : `${int(a.open)} קצוות פתוחים${a.nonManifold ? ` · ${int(a.nonManifold)} כפולים` : ""}`,
    why: watertight ? "הגוף סגור מכל הצדדים: תוכנת החיתוך יודעת מה פנים ומה חוץ." : "יש חורים במעטפת. תוכנת החיתוך עלולה לדלג על אזורים או למלא חלל. מתקנים ב-Bambu Studio (לחיצה ימנית, Fix model) או מייצאים מחדש מהמקור.",
    how: "ריתוך קודקודים לפי מיקום וספירת משולשים לכל קצה. קצה עם משולש אחד הוא חור, ועם יותר משניים הוא קצה כפול.",
  });
  const orient = a.flipped === 0 && a.volume > 0;
  g.valid.push({
    id: "faces", st: orient ? "ok" : "warn", k: "כיוון פאות", v: orient ? "תקין" : a.volume <= 0 ? "הפוך כולו" : `${int(a.flipped)} קצוות הפוכים`,
    why: orient ? "כל הפאות פונות החוצה." : "חלק מהפאות פונות פנימה. רוב תוכנות החיתוך מתקנות לבד, ואם החיתוך נראה חסר מתקנים במקור.",
    how: "כל קצה פנימי צריך להופיע פעם אחת בכל כיוון, והנפח המחושב צריך להיות חיובי.",
  });
  const floating = comps.filter((c) => c.floating), dust = (a.components || []).filter((c) => c.dust);
  if (floating.length) g.valid.push({
    id: "floating", st: "bad", k: "חלקים באוויר", v: `${int(floating.length)} לא נוגעים במשטח`,
    why: `הנמוך שבהם מתחיל בגובה ${num(Math.min(...floating.map((c) => c.min[2] - a.min[2])))} מ"מ. בלי תמיכות הוא יודפס על כלום.`,
    how: "לכל חלק נפרד בקובץ נבדק אם הנקודה הנמוכה שלו יושבת על המשטח.",
    act: { id: "drop", label: "הורדה למשטח" }, show: { comps: floating.map((c) => c.id) },
  });
  if (dust.length) g.valid.push({
    id: "dust", st: "warn", k: "רסיסים", v: `${int(dust.length)} גופים זעירים`,
    why: "גופים קטנים מ-2 מ\"מ שלא מחוברים לשום דבר. בדרך כלל שאריות מהייצוא, והם יוצרים נקודות פלסטיק מיותרות.",
    how: "חלק נפרד שנפחו קטן ממ\"מ מעוקב אחד.", act: { id: "dust", label: "מחיקת הרסיסים" }, show: { comps: dust.map((c) => c.id) },
  });

  // ---------- 2. יחזיק עד הסוף? ----------
  const onBed = real.filter((c) => !c.floating);
  const minContact = onBed.length ? Math.min(...onBed.map((c) => c.contact)) : a.contact;
  const contactCm = minContact / 100;
  const multi = onBed.length > 1;
  g.risk.push({
    id: "contact", st: contactCm >= 1 ? "ok" : contactCm >= 0.15 ? "warn" : "bad", k: "הדבקה למשטח", v: `${num(contactCm, contactCm < 1 ? 2 : 1)} סמ"ר${multi ? " בחלק הקטן" : ""}`,
    why: contactCm >= 1 ? "שטח המגע מספיק, בלי Brim." : contactCm >= 0.15 ? "שטח מגע קטן: החלק עלול להתנתק. מוסיפים Brim של 5 מ\"מ." : "כמעט אין מגע עם המשטח. מסובבים כך שפאה שטוחה תשב למטה, או מוסיפים Raft.",
    how: "סכום שטח הפאות שפונות ישר למטה ויושבות על המשטח. מתחת ל-1 סמ\"ר ההדבקה חלשה.",
  });
  const worst = onBed.reduce((m, c) => (c.slender > (m?.slender || 0) ? c : m), null);
  const tipping = onBed.filter((c) => c.tips);
  const sl = worst?.slender || 0;
  g.risk.push({
    id: "stability", st: tipping.length ? "bad" : sl >= 6 ? "warn" : "ok", k: "יציבות", v: tipping.length ? "מרכז הכובד מחוץ לבסיס" : sl >= 99 ? "כמעט בלי בסיס" : `גובה פי ${num(sl)} מהבסיס`,
    why: tipping.length ? "החלק ייפול תוך כדי ההדפסה. מסובבים אותו, או מוסיפים תמיכות מתחת לצד הכבד." : sl >= 6 ? "גבוה וצר: בשכבות העליונות הנחיר מנדנד אותו, והוא עלול להינתק. Brim, והאטה בחלק העליון." : "הבסיס רחב מספיק ביחס לגובה.",
    how: "היחס בין גובה החלק לצד הקצר של שטח המגע, ומיקום מרכז הכובד מול שטח המגע. מעל פי 6 החלק מתנדנד.",
    show: worst && (tipping.length || sl >= 6) ? { comps: [(tipping[0] || worst).id] } : null,
  });
  const oh = a.area ? (100 * a.overhang) / a.area : 0;
  const supG = (a.support || 0) * 0.15 / 1000 * 1.24;
  g.risk.push({
    id: "overhang", st: oh < 3 ? "ok" : "warn", k: "תליות", v: `${num(oh)}% מהשטח`,
    why: oh < 3 ? "כמעט שום דבר לא תלוי באוויר: מדפיסים בלי תמיכות." : oh < 12 ? `בוחרים תמיכות שנוגעות רק במשטח, כ-${num(supG)} גרם.` : `חובה תמיכות עץ, כ-${num(supG)} גרם, או הנחה אחרת שבה פחות תלוי.`,
    how: "פאות שפונות למטה בזווית של יותר מ-45° ולא יושבות על המשטח. עד 3% בלי תמיכות.", show: oh > 0 ? { flag: F_OVERHANG } : null,
  });
  const isl = a.islands?.count || 0;
  g.risk.push({
    id: "islands", st: isl ? "warn" : "ok", k: "אלמנטים שמתחילים באוויר", v: isl ? `${int(isl)} נקודות` : "אין",
    why: isl ? `הנמוך בגובה ${num(a.islands.points[0][2] - a.min[2])} מ"מ. השכבה הראשונה שלהם מודפסת על כלום: חובה תמיכה מתחת לכל אחד.` : "כל חלק של המודל נבנה על שכבה שמתחתיו.",
    how: "נקודה נמוכה מכל שכנותיה, שאינה על המשטח, והפאות סביבה פונות למטה.", show: isl ? { points: a.islands.points } : null,
  });
  const th = a.thin || { share: 0 };
  const thinBad = th.share > 0.02;
  g.risk.push({
    id: "thin", st: thinBad ? "warn" : "ok", k: "דפנות דקות", v: thinBad ? `${num(th.share * 100, 0)}% מהשטח, עד ${num(th.min, 2)} מ"מ` : th.samples ? "אין" : "לא נבדק",
    why: thinBad ? (th.min < 0.4 ? "יש דפנות דקות מרוחב הנחיר (0.4 מ\"מ): הן לא יודפסו בכלל. מעבים במקור, או מפעילים Arachne." : "דפנות של פחות משני קווי נחיר (0.8 מ\"מ) שבירות ונסדקות בין השכבות.") : "אין דפנות דקות משני קווי נחיר.",
    how: `דגימה של ${int(th.samples || 0)} נקודות על המשטח: מכל אחת נמדד המרחק פנימה עד הדופן שממול.`, show: thinBad ? { flag: F_THIN } : null,
  });
  const shapes = a.shapes || [];
  const neck = shapes.filter((x) => x.neck).sort((x, y) => x.neck.area - y.neck.area)[0];
  if (neck) g.risk.push({
    id: "neck", st: "warn", k: "צוואר צר", v: `${num(neck.neck.w)} מ"מ בגובה ${num(neck.neck.z)}`,
    why: "נקודת השבירה של החלק: השכבות נפרדות בדיוק שם כשמפעילים כוח מהצד. מעבים, או מדפיסים בשכיבה כדי שהשכבות יעברו לאורך הצוואר.",
    how: `חתכים אופקיים לאורך הגובה. נמצא חתך של ${num(neck.neck.area)} מ"מ מרובע, שמעליו ומתחתיו יש לפחות פי 2.5 חומר.`, show: { comps: neck.ids },
  });
  // רק בחלק קטן: במודל רחב, פסגה קטנה מתקררת בזמן שהנחיר עובד על שאר השכבה
  const tip = shapes.find((x) => x.tip && Math.max(x.size[0], x.size[1]) < 80);
  if (tip) g.risk.push({
    id: "tip", st: "warn", k: "קצה דק בראש", v: `${num(tip.tip.area, 2)} מ"מ מרובע`,
    why: "השכבות האחרונות קטנות מאוד, והפלסטיק לא מספיק להתקרר: הקצה יוצא מעוך. מדפיסים שני עותקים יחד, או מגדירים זמן שכבה מינימלי של 8 שניות.",
    how: "השטח הממוצע של החתך בשני המילימטרים העליונים.", show: { comps: tip.ids },
  });
  const longC = onBed.reduce((m, c) => Math.max(m, c.contact > 0 ? Math.hypot(c.cmax[0] - c.cmin[0], c.cmax[1] - c.cmin[1]) : 0), 0);
  if (longC > 150) g.risk.push({
    id: "warp", st: "warn", k: "התרוממות פינות", v: `בסיס של ${int(longC)} מ"מ באלכסון`,
    why: "בסיס שטוח וגדול מתכווץ בקירור, והפינות מתרוממות. מנקים את הפלטה, מדפיסים שכבה ראשונה איטית, ובפינות חדות מוסיפים Brim.",
    how: "אלכסון שטח המגע. מעל 150 מ\"מ הסיכון עולה, בעיקר בחומרים שאינם PLA.",
  });

  // ---------- 3. כמה זמן וחומר? ----------
  const needSup = oh >= 3 || isl > 0;
  const est = estimate(a, { infill, layer: L, supports: needSup });
  const meters = est.grams / (1.24 * Math.PI * 0.0875 ** 2) / 100; // פילמנט 1.75 מ"מ
  const V = Math.abs(a.volume);
  g.save.push({
    id: "sum", st: "info", k: "זמן וחומר (הערכה)", v: `כ-${mins(est.hours)} · ${int(est.grams)} גרם`,
    why: `${num(meters, 0)} מטר פילמנט${needSup ? `, מתוכם כ-${num(est.supportGrams)} גרם תמיכות` : ""}. נפח המודל ${num(V / 1000)} סמ"ק.`,
    how: "הנחות: PLA 1.24 גרם לסמ\"ק, קליפה 1.2 מ\"מ, מילוי לפי הבחירה, ספיקה 12 מ\"מ מעוקב לשנייה בשכבה של 0.2. תוכנת החיתוך תיתן מספר מדויק.",
  });
  const usedShare = V ? (est.used - (needSup ? (a.support || 0) * 0.15 : 0)) / V : 1;
  g.save.push({
    id: "hollow", st: "info", k: "כמה מהנפח הוא חומר", v: `${int(usedShare * 100)}%`,
    why: usedShare > 0.9 ? "המודל קטן או דק: כמעט כולו קליפה, והמילוי כמעט לא משפיע." : `המודל לא מודפס מלא: קליפה של 1.2 מ"מ, ובפנים רשת של ${int(infill * 100)}%. השאר אוויר.`,
    how: "נפח הקליפה ועוד נפח הפנים כפול אחוז המילוי, חלקי נפח המודל.",
  });
  // ההנחה שחוסכת הכי הרבה תמיכות, מבין שש ההנחות הישרות
  const cur = a.orientations?.[0];
  let best = null;
  for (const o of a.orientations || []) {
    const foot = [0, 1, 2].filter((k) => k !== o.axis).map((k) => s[k]);
    const okFit = o.height <= p.h && ((foot[0] <= p.w && foot[1] <= p.d) || (foot[1] <= p.w && foot[0] <= p.d));
    if (!okFit || o.contact < Math.min(100, a.contact * 0.5 || 20)) continue;
    if (!best || o.support < best.support - 1 || (Math.abs(o.support - best.support) <= 1 && o.height < best.height)) best = o;
  }
  const saveG = best && cur ? (cur.support - best.support) * 0.15 / 1000 * 1.24 : 0;
  const bestOrient = best && best.id !== "z+" && saveG >= 0.3 && best.support < cur.support * 0.75 ? best : null;
  if (bestOrient) g.save.push({
    id: "orient", st: "tip", k: "הנחה חסכונית יותר", v: `חוסך כ-${num(saveG)} גרם`,
    why: `${bestOrient.name}: ${bestOrient.support < 1 ? "בלי תמיכות בכלל" : "הרבה פחות תמיכות"}, וכ-${int(saveG / 1.24 * 1000 / 12 / 60 * 1.6)} דקות פחות. גם הצד התחתון יוצא חלק יותר.`,
    how: "נפח התמיכות חושב לכל אחת משש ההנחות הישרות, ונבחרה זו שדורשת הכי מעט, מבין אלה שנכנסות למדפסת ויש להן בסיס.",
    act: { id: "orient", arg: bestOrient.id, label: "סיבוב להנחה הזו" },
  });
  if (infill > 0.1 && usedShare <= 0.9) {
    const e10 = estimate(a, { infill: 0.1, layer: L, supports: needSup });
    if (est.grams - e10.grams >= 1) g.save.push({
      id: "infill", st: "tip", k: "מילוי 10%", v: `חוסך ${int(est.grams - e10.grams)} גרם`,
      why: `לחפץ נוי או לדגם, 10% מספיק: ${mins(est.hours - e10.hours)} פחות. לחלק שנושא משקל משאירים 15% עד 25%.`,
      how: "אותה הערכה, עם מילוי של 10%.", act: { id: "infill", arg: "0.1", label: "מעבר ל-10%" },
    });
  }
  const stairShare = a.area ? a.stair / a.area : 0;
  if (L < 0.28 && stairShare < 0.08 && est.hours > 1) {
    const e28 = estimate(a, { infill, layer: 0.28, supports: needSup });
    g.save.push({
      id: "layer", st: "tip", k: "שכבה 0.28", v: `חוסך ${mins(est.hours - e28.hours)}`,
      why: "במודל הזה כמעט אין שיפועים מתונים, ולכן שכבה עבה כמעט לא תיראה. מתאים לטיוטה ולחלקים טכניים.",
      how: "אותה הערכה, עם שכבה של 0.28 מ\"מ.", act: { id: "layer", arg: "0.28", label: "מעבר ל-0.28" },
    });
  }

  // ---------- 4. איך זה ייראה? ----------
  const layers = Math.max(1, Math.ceil(s[2] / L - 1e-6));
  g.finish.push({
    id: "stair", st: stairShare >= 0.08 ? "warn" : "ok", k: "מדרגות שכבה", v: `${num(stairShare * 100, 0)}% מהשטח`,
    why: stairShare >= 0.08 ? (L > 0.12 ? "שיפועים מתונים מראים את השכבות כמו קווי גובה במפה. שכבה של 0.12 מחליקה אותם, במחיר של זמן." : "שיפועים מתונים יראו קווי שכבה גם ב-0.12. להחלקה מלאה: Variable layer height בתוכנת החיתוך.") : "אין כמעט שיפועים מתונים: קווי השכבה כמעט לא ייראו.",
    how: "שטח הפאות שפונות למעלה בשיפוע של 3° עד 20° מהאופק, שבהן כל שכבה יוצרת מדרגה רחבה.",
    act: stairShare >= 0.08 && L > 0.12 ? { id: "layer", arg: "0.12", label: "מעבר ל-0.12" } : null, show: stairShare > 0 ? { flag: F_STAIR } : null,
  });
  g.finish.push({
    id: "scar", st: oh >= 3 ? "warn" : "ok", k: "צד תחתון", v: oh >= 3 ? `${num(a.overhang / 100)} סמ"ר מחוספס` : "חלק",
    why: oh >= 3 ? "במקום שבו התמיכות נוגעות במודל המשטח יוצא מחוספס. אם הצד הזה נראה, מסובבים אותו למעלה." : "הפאה שעל המשטח יוצאת חלקה כמו הפלטה, ואין צלקות של תמיכות.",
    how: "שטח הפאות התלויות, שם התמיכות נוגעות במודל.", show: oh >= 3 ? { flag: F_OVERHANG } : null,
  });
  g.finish.push({
    id: "layers", st: "info", k: "שכבות", v: `${int(layers)} × ${L} מ"מ`,
    why: L <= 0.12 ? "שכבה דקה: פרטים עדינים, והדפסה ארוכה בערך פי 1.6." : L >= 0.28 ? "שכבה עבה: מהיר, והשכבות ייראו." : "האיזון המקובל בין דיוק לזמן.",
    how: "גובה המודל חלקי גובה השכבה.",
  });
  g.finish.push({
    id: "mesh", st: a.degenerate ? "warn" : "info", k: "רזולוציית הרשת", v: `${int(a.triangles)} משולשים`,
    why: a.degenerate ? `${int(a.degenerate)} משולשים בלי שטח. לא מזיק בדרך כלל, אבל מעיד על ייצוא לא נקי.` : `${int(a.vertices)} קודקודים. משטח עגול עם מעט משולשים יודפס מצולע: מייצאים ברזולוציה גבוהה יותר.`,
    how: `ספירת המשולשים והקודקודים הייחודיים${ctx.bytes ? `. גודל הקובץ ${num(ctx.bytes / 1048576)} מ"ב` : ""}.`,
  });

  // ---------- 5. איך זה יתחבר? ----------
  const nShapes = new Set(comps.map((c) => c.sig)).size;
  g.join.push({
    id: "parts", st: "info", k: "חלקים בקובץ", v: comps.length <= 1 ? "חלק אחד" : `${int(comps.length)} חלקים, ${int(nShapes)} צורות`,
    why: comps.length <= 1 ? "הקובץ הוא גוף אחד רציף." : "לוחצים על חלק בתצוגה כדי לבחור אותו, למחוק, לשכפל או להוריד אותו לבד.",
    how: "משולשים שחולקים קודקוד שייכים לאותו חלק.",
  });
  if (onBed.length > 1 && onBed.length <= 400) {
    let gap = Infinity;
    for (let i = 0; i < onBed.length; i++) for (let k = i + 1; k < onBed.length; k++) {
      const A = onBed[i], B = onBed[k];
      const dx = Math.max(A.min[0] - B.max[0], B.min[0] - A.max[0]), dy = Math.max(A.min[1] - B.max[1], B.min[1] - A.max[1]);
      gap = Math.min(gap, Math.max(dx, dy));
    }
    g.join.push({
      id: "gap", st: gap < 0.4 ? "warn" : "ok", k: "רווח בין חלקים", v: gap < 0 ? "תיבות חופפות" : `${num(gap)} מ"מ לפחות`,
      why: gap < 0.4 ? "חלקים קרובים מדי נדבקים זה לזה בהדפסה. מרחיקים ל-2 מ\"מ לפחות, או מסדרים מחדש." : gap < 2 ? "יודפסו בנפרד, אבל קשה להכניס אצבע ביניהם. ייתכנו חוטים דקים." : "החלקים רחוקים מספיק: יודפסו בנפרד ויוסרו בקלות.",
      how: "המרחק הקטן ביותר בין התיבות החוסמות של כל שני חלקים.", act: gap < 2 ? { id: "arrange", label: "סידור מחדש" } : null,
    });
  }
  const J = a.joints || { pairs: [] };
  for (const [i, pr] of J.pairs.slice(0, 4).entries()) g.join.push(jointItem(`joint${i}`, pr, "פין ושקע בקובץ", { comps: [pr.pinId, pr.socketId] }));
  const pinS = shapes.filter((x) => x.pin), socS = shapes.filter((x) => x.socket);
  const paired = new Set(J.pairs.flatMap((x) => [x.pinId, x.socketId]));
  const lonePin = pinS.find((x) => !paired.has(x.id)), loneSoc = socS.find((x) => !paired.has(x.id));
  if (ctx.mate?.fit) g.join.push(jointItem("mate", ctx.mate.fit, `מול "${ctx.mate.name}"`, null));
  else if (lonePin || loneSoc) {
    const q = lonePin?.pin, k = loneSoc?.socket;
    g.join.push({
      id: "lone", st: ctx.mate?.missing ? "info" : "tip", k: q ? "פין לחיבור" : k.through ? "חור עובר" : "שקע לחיבור",
      v: q ? `${num(q.w, 2)} × ${num(q.d, 2)}, גובה ${num(q.h)}` : `${num(k.w, 2)} × ${num(k.d, 2)}, עומק ${num(k.depth)}`,
      why: ctx.mate?.missing ? "לא נמצא בספרייה חלק תואם לפי השם. פותחים את החלק השני, או מסדרים את שניהם על פלטה אחת, והחיבור ייבדק לבד." : "החלק הזה מתחבר לחלק אחר. כדי לדעת אם יחזיק בלי להתפרק, משווים אותו מול החלק השני.",
      how: q ? "חתכים אופקיים: קטע צר בראש החלק, שמתחתיו הגוף מתרחב בבת אחת." : "חתכים אופקיים: חור שפתוח בתחתית ונסגר בגובה.",
      act: ctx.mate?.missing ? null : { id: "mate", label: "בדיקה מול החלק השני" }, show: { comps: (lonePin || loneSoc).ids },
    });
  }
  const bedSocket = socS.find((x) => !x.socket.through);
  if (bedSocket) g.join.push({
    id: "foot", st: "tip", k: "רגל פיל בפתח השקע", v: "מצר ב-0.1 עד 0.2 מ\"מ",
    why: "השקע נפתח אל המשטח, והשכבה הראשונה נמעכת ומתרחבת. הפתח יוצא צר יותר והפין לא נכנס. מפעילים Elephant foot compensation של 0.15 מ\"מ.",
    how: "נמצא שקע שהפתח שלו בשכבה הראשונה.", show: { comps: bedSocket.ids },
  });
  if (pinS.length && !J.pairs.length && !ctx.mate?.fit) {
    const q = pinS[0].pin, thin = Math.min(q.w, q.d);
    if (thin < 3.5 && q.h > 1.5 * thin) g.join.push({
      id: "pinweak", st: "warn", k: "פין דק", v: `${num(thin, 2)} מ"מ`,
      why: "הפין מודפס עומד, והשכבות חוצות אותו: הוא נשבר בכיפוף. מעבים ל-4 מ\"מ לפחות, או מעלים את מספר הקירות ל-4.", how: "הצד הצר של הפין מול הגובה שלו.", show: { comps: pinS[0].ids },
    });
  }

  for (const c of ctx.extra || []) g.valid.push({ id: `x${g.valid.length}`, why: c.how, how: "בקרת העיצוב של המחולל.", ...c });

  const groups = GROUPS.map((G) => {
    const items = g[G.id];
    const st = items.some((i) => i.st === "bad") ? "bad" : items.some((i) => i.st === "warn") ? "warn" : "ok";
    return { ...G, items, st, bad: items.filter((i) => i.st === "bad").length, warn: items.filter((i) => i.st === "warn").length, tips: items.filter((i) => i.st === "tip").length };
  });
  const all = groups.flatMap((x) => x.items);
  const bad = all.filter((i) => i.st === "bad").length, warn = all.filter((i) => i.st === "warn").length, tips = all.filter((i) => i.st === "tip").length;
  const verdict = bad ? { st: "bad", text: `לא להדפיס עדיין: ${bad === 1 ? "תקלה אחת" : `${bad} תקלות`}` }
    : warn ? { st: "warn", text: `אפשר להדפיס, עם ${warn === 1 ? "הערה אחת" : `${warn} הערות`}` } : { st: "ok", text: "מוכן להדפסה" };

  // ---------- מה להגדיר בתוכנת החיתוך ----------
  const steps = [];
  for (const i of all.filter((x) => x.st === "bad")) steps.push({ st: "bad", k: "קודם לתקן", v: i.k, how: i.why });
  if (fits) steps.push({ st: "ok", k: "הנחה על המשטח", v: bestOrient ? "כדאי לסובב" : fitA ? "כמו בתצוגה" : "סיבוב 90°", how: bestOrient ? `${bestOrient.name} חוסך כ-${num(saveG)} גרם תמיכות. הכפתור בשלב הבדיקה מסובב.` : "התחתית בתצוגה היא מה שיושב על המשטח." });
  steps.push(!needSup ? { st: "ok", k: "תמיכות", v: "בלי", how: "כמעט שום דבר לא תלוי. מכבים Supports." }
    : oh < 12 && !isl ? { st: "warn", k: "תמיכות", v: "רק מהמשטח", how: "Supports: On build plate only. בודקים בתצוגה המקדימה של החיתוך." }
    : { st: "warn", k: "תמיכות", v: "עץ, בכל מקום", how: `Tree supports, כ-${num(est.supportGrams)} גרם.${isl ? ` ${int(isl)} אלמנטים מתחילים באוויר וצריכים תמיכה מתחתם.` : ""}` });
  steps.push(contactCm < 1 || sl >= 6 ? { st: "warn", k: "הדבקה", v: "Brim של 5 מ\"מ", how: contactCm < 1 ? `רק ${num(contactCm, 2)} סמ"ר נוגעים במשטח.` : "החלק גבוה וצר, ושוליים מחזיקים אותו." } : { st: "ok", k: "הדבקה", v: "בלי תוספת", how: `${num(contactCm)} סמ"ר נוגעים במשטח.` });
  if (bedSocket) steps.push({ st: "warn", k: "רגל פיל", v: "פיצוי 0.15 מ\"מ", how: "Elephant foot compensation, כדי שפתח השקע לא יוצר." });
  if (thinBad) steps.push({ st: "warn", k: "דפנות דקות", v: "Arachne", how: "Wall generator: Arachne מדפיס דפנות דקות ברוחב משתנה." });
  if (tip) steps.push({ st: "warn", k: "קירור", v: "8 שניות לשכבה", how: "Minimum layer time, כדי שהקצה הדק לא יימעך. או שני עותקים על הפלטה." });
  steps.push({ st: "info", k: "גובה שכבה", v: `${L} מ"מ`, how: L <= 0.12 ? "פרטים עדינים, הדפסה ארוכה." : L >= 0.28 ? "מהיר, השכבות ייראו." : "האיזון המקובל." });
  steps.push({ st: "info", k: "מילוי", v: `${int(infill * 100)}%`, how: infill >= 1 ? "מלא: כבד וחזק." : infill <= 0.1 ? "קל ומהיר, לחפץ נוי." : "מספיק לחפץ שמחזיקים ביד." });
  steps.push({ st: "info", k: "חומר", v: "PLA", how: ctx.topic === "menorah" ? "PLA מתרכך מעל כ-60°. לנרות אמיתיים: גביעי מתכת בשקעים, או נורות LED." : "ההערכה מניחה PLA." });
  steps.push({ st: "info", k: "אחרון", v: "הורדה וחיתוך", how: `מורידים את הקובץ, פותחים ב-${p.slicer || "תוכנת החיתוך"}, ומגדירים את אותם ערכים.` });

  return { groups, verdict, bad, warn, tips, est, meters, layers, steps, bestOrient, fits, needSup };
}

function jointItem(id, pr, label, show) {
  return {
    id, st: pr.st, k: label, v: `מרווח ${num(pr.clear, 2)} מ"מ לצד`,
    why: `${pr.text}. אחיזה של ${num(pr.engage)} מ"מ.${pr.notes.length ? " " + pr.notes.join(". ") + "." : ""}`,
    how: `פין ${num(pr.pin.w, 2)} × ${num(pr.pin.d, 2)} בגובה ${num(pr.pin.h)}, מול שקע ${num(pr.socket.w, 2)} × ${num(pr.socket.d, 2)} בעומק ${num(pr.socket.depth)}. הכלל: 0.15 עד 0.25 מ"מ לצד מחזיק בחיכוך, ומעל 0.3 רופף.`,
    show,
  };
}

export function mateFit(a, b) {
  // החיבור בין שני קבצים: הפין של אחד מול השקע של השני
  const pa = a.shapes?.find((x) => x.pin)?.pin, sa = a.shapes?.find((x) => x.socket)?.socket;
  const pb = b.shapes?.find((x) => x.pin)?.pin, sb = b.shapes?.find((x) => x.socket)?.socket;
  const pin = pa && sb ? pa : pb && sa ? pb : null, socket = pa && sb ? sb : pb && sa ? sa : null;
  return pin && socket ? { pin, socket, ...fit(pin, socket) } : null;
}
