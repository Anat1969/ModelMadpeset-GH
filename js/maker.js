// מסך "יצירה מתמונה": מחוונים, טעינת תמונה, ויצירה חיה שנפתחת ישר בבקרה.
import { loadManifold, facadeImage, buildMenorah, buildRelief, buildSilhouette, imageToGray, toSTL,
  MENORAH_DEFAULTS, RELIEF_DEFAULTS, SIL_DEFAULTS } from "./make.js";

export function createMaker({ $, toast, fmt, openBuffer }) {
  const root = $("maker");
  const M = { ...MENORAH_DEFAULTS }, R = { ...RELIEF_DEFAULTS, mode: "relief" }, S = { ...SIL_DEFAULTS };
  const img = { relief: null, sil: null };
  let tab = "menorah", timer = null, busy = false, again = false, lastKey = "";
  const units = { width: "מ\"מ", depth: "מ\"מ", candleD: "מ\"מ", socket: "מ\"מ", height: "מ\"מ", base: "מ\"מ" };

  const out = (id, v, u = "מ\"מ") => { const o = $(id); if (o) o.textContent = u ? `${fmt(v, v % 1 ? 1 : 0)} ${u}` : v; };
  function syncOutputs() {
    for (const k of ["width", "depth", "candleD", "socket"]) out(`o-${k}`, M[k]);
    for (const k of ["width", "height", "base"]) out(`o-r-${k}`, R[k]);
    out("o-r-smooth", R.smooth ? `${R.smooth}` : "בלי", "");
    for (const k of ["width", "height"]) out(`o-s-${k}`, S[k]);
    out("o-s-base", S.base, S.base ? "מ\"מ" : "");
    if (!S.base) $("o-s-base").textContent = "בלי";
    $("o-s-threshold").textContent = `${Math.round(S.threshold * 100)}%`;
  }

  // ---------- טאבים ----------
  root.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => show(b.dataset.tab)));
  function show(t) {
    tab = t;
    root.querySelectorAll("[data-tab]").forEach((b) => b.classList.toggle("on", b.dataset.tab === t));
    root.querySelectorAll("[data-pane]").forEach((p) => (p.hidden = p.dataset.pane !== t));
    history.replaceState(null, "", `?make=${t}`);
    if (t !== "menorah" && !img[t]) return useSample(t);
    schedule(0);
  }

  // ---------- מחוונים ומתגים ----------
  root.querySelectorAll("[data-p]").forEach((i) => i.addEventListener("input", () => { M[i.dataset.p] = +i.value; syncOutputs(); schedule(); }));
  root.querySelectorAll("[data-rp]").forEach((i) => i.addEventListener("input", () => { R[i.dataset.rp] = +i.value; syncOutputs(); schedule(); }));
  root.querySelectorAll("[data-sp]").forEach((i) => i.addEventListener("input", () => { S[i.dataset.sp] = +i.value; syncOutputs(); drawSil(); schedule(); }));
  root.querySelectorAll("[data-t]").forEach((b) => b.addEventListener("click", () => {
    const k = b.dataset.t, on = !b.classList.contains("on");
    b.classList.toggle("on", on);
    if (k === "lay") M.stand = !on; else M[k] = on;
    schedule(0);
  }));
  root.querySelectorAll("[data-r]").forEach((b) => b.addEventListener("click", () => {
    R.mode = b.dataset.r; R.invert = R.mode === "litho";
    root.querySelectorAll("[data-r]").forEach((x) => x.classList.toggle("on", x === b));
    if (R.mode === "litho" && R.base < 0.8) R.base = 0.8;
    drawRelief(); schedule(0);
  }));
  root.querySelector("[data-st]").addEventListener("click", (e) => {
    S.invert = !S.invert; e.currentTarget.classList.toggle("on", S.invert); drawSil(); schedule(0);
  });

  // ---------- תמונה ----------
  let pickFor = null;
  root.querySelectorAll("[data-pick]").forEach((b) => b.addEventListener("click", () => { pickFor = b.dataset.pick; $("imgInput").click(); }));
  root.querySelectorAll("[data-sample]").forEach((b) => b.addEventListener("click", () => useSample(b.dataset.sample)));
  $("imgInput").addEventListener("change", async (e) => {
    const f = e.target.files[0]; e.target.value = "";
    if (f) setImage(pickFor || tab, await loadImg(URL.createObjectURL(f)), f.name.replace(/\.[^.]+$/, ""));
  });
  // הדבקה של תמונה כשהמסך פתוח
  window.addEventListener("paste", async (e) => {
    if (root.hidden || tab === "menorah") return;
    const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith("image/"));
    if (f) { e.stopImmediatePropagation(); setImage(tab, await loadImg(URL.createObjectURL(f)), "תמונה מודבקת"); }
  }, true);

  function loadImg(src) {
    return new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("התמונה לא נטענה")); i.src = src; });
  }
  async function useSample(t) {
    // לתבליט: התמונה עצמה. לצללית: שרטוט החזית, כי בתמונה הבתים והרקע באותה בהירות
    if (t === "sil") setImage(t, facadeImage(), "חזית החנוכייה");
    else setImage(t, await loadImg("assets/hanukiya.webp"), "חנוכיית בתים");
  }
  function setImage(t, el, name) {
    img[t] = { el, name };
    if (t === "relief") drawRelief(); else drawSil();
    if (t === tab) schedule(0);
  }
  function drawPrev(canvas, el, paint) {
    const g = canvas.getContext("2d"), W = canvas.width, H = canvas.height;
    g.clearRect(0, 0, W, H);
    if (!el) return;
    const r = Math.min(W / el.width, H / el.height), w = el.width * r, h = el.height * r;
    g.drawImage(el, (W - w) / 2, (H - h) / 2, w, h);
    if (paint) {
      const d = g.getImageData(0, 0, W, H);
      paint(d.data);
      g.putImageData(d, 0, 0);
    }
  }
  function drawRelief() {
    drawPrev($("reliefPrev"), img.relief?.el, (p) => {
      for (let i = 0; i < p.length; i += 4) {
        if (!p[i + 3]) continue;
        let v = 0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2];
        if (R.invert) v = 255 - v;
        p[i] = p[i + 1] = p[i + 2] = v;
      }
    });
  }
  function drawSil() {
    drawPrev($("silPrev"), img.sil?.el, (p) => {
      for (let i = 0; i < p.length; i += 4) {
        if (!p[i + 3]) continue;
        const v = (0.2126 * p[i] + 0.7152 * p[i + 1] + 0.0722 * p[i + 2]) / 255;
        const on = (v < S.threshold) !== S.invert;
        p[i] = p[i + 1] = p[i + 2] = on ? 17 : 244;
      }
    });
  }

  // ---------- יצירה ----------
  function schedule(ms = 220) { clearTimeout(timer); timer = setTimeout(run, ms); }
  async function run() {
    if (busy) { again = true; return; }
    busy = true;
    try {
      const first = !lastKey;
      if (first) toast("טוען את מנוע הגאומטריה…", 0);
      let pos, name, extra = [], view = "iso";
      if (tab === "menorah") {
        const wasm = await loadManifold();
        const r = await buildMenorah(M, wasm);
        pos = r.pos; name = `חנוכיית בתים ${M.width} מ"מ${M.stand ? "" : " (על הגב)"}`;
        extra = menorahChecks(r.info);
        $("menorahInfo").innerHTML = `<b>${r.info.lights} נרות ושמש.</b> ${M.aligned ? `שורת הנרות בגובה <b>${fmt(r.info.rowHeight)} מ"מ</b>, השמש בראש המגדל.` : "כל נר בגובה של הנישה שלו, כמו בתמונה."} ${M.stand ? "בעמידה יש תליות בתקרות הנישות. <b>שוכבת על הגב</b> מורידה אותן כמעט לאפס." : "על הגב: הנישות פתוחות למעלה, וכמעט בלי תמיכות."}`;
      } else if (tab === "relief") {
        if (!img.relief) return;
        const g = imageToGray(img.relief.el, 220);
        pos = buildRelief(g, R); view = "iso";
        name = `${R.mode === "litho" ? "ליטופן" : "תבליט"}: ${img.relief.name}`;
        extra = [{ st: "info", k: R.mode === "litho" ? "ליטופן" : "תבליט", v: `${fmt(R.base)} עד ${fmt(R.base + R.height)} מ"מ`,
          how: R.mode === "litho" ? "הכהה בתמונה עבה, הבהיר דק. מדפיסים בלבן, במילוי 100% ובשכבה נמוכה, ומאירים מאחור. כדאי להדפיס עומד על הצד." : "הבהיר בתמונה גבוה, הכהה נמוך. החלקה מורידה רעש של פיקסלים." }];
      } else {
        if (!img.sil) return;
        const g = imageToGray(img.sil.el, 360);
        const wasm = await loadManifold();
        const r = await buildSilhouette(g, S, wasm);
        pos = r.pos; name = `צללית: ${img.sil.name}`;
        extra = [{ st: r.info.parts > 40 ? "warn" : "info", k: "חלקים בצללית", v: r.info.parts.toLocaleString("he-IL"),
          how: `איים של פחות מ-2 מ"מ רבועים נמחקו. ${S.base ? "לוח הבסיס מחבר את כל החלקים לגוף אחד." : "בלי לוח בסיס, כל חלק מודפס בנפרד: כדאי לוח בסיס כשיש הרבה חלקים."}` }];
      }
      const key = tab + (tab === "menorah" ? M.stand : R.mode);
      const keepView = key === lastKey;
      lastKey = key;
      const buffer = toSTL(pos, "madpeset");
      await openBuffer(buffer, name, "stl", {}, { pos, extra, keepView, quiet: true, view });
      if (first) toast("נוצר. הבקרה ושכבות ההדפסה מוכנות", 2200);
    } catch (e) {
      console.error(e);
      toast(`היצירה נכשלה: ${e.message}`, 6000);
    } finally {
      busy = false;
      if (again) { again = false; schedule(0); }
    }
  }

  function menorahChecks(info) {
    const c = [];
    c.push({ st: "info", k: "נרות", v: `${info.lights} + שמש`,
      how: M.aligned ? "שמונה שקעים באותו גובה ובשורה אחת, והשמש גבוה מהם, בראש המגדל." : "גובה כל נר לפי הנישה בתמונה. אם חשוב שהנרות יהיו בשורה אחת ובגובה אחד, מפעילים \"שורה אחת\"." });
    c.push({ st: info.minClear < 30 ? "warn" : "ok", k: "מקום מעל הלהבה", v: `${fmt(info.minClear)} עד ${fmt(info.maxClear)} מ"מ`,
      how: "המרחק מרצפת הנישה לתקרה שלה. PLA מתרכך בכ-60 מעלות: להבה אמיתית קרובה לתקרה תעוות אותה. הנחה זהירה: נרות LED, או גביע מתכת ונר קצר בנישות הגבוהות." });
    c.push({ st: "info", k: "שקע לנר", v: `קוטר ${fmt(M.candleD)} · עומק ${fmt(M.socket, 0)} מ"מ`,
      how: "המדפסת מוסיפה כ-0.2 מ\"מ לקיר: אם הנר נכנס בדוחק, מגדילים את הקוטר בחצי מ\"מ. קוטר הנרות משתנה בין יצרנים, ולכן מודדים לפני." });
    return c;
  }

  syncOutputs();
  return { show, get tab() { return tab; } };
}
