// מסך "יצירה מתמונה": מחוונים, טעינת תמונה, ויצירה חיה שנפתחת ישר בבקרה.
import { loadManifold, buildRelief, buildSilhouette, imageToGray, toSTL, rng, RELIEF_DEFAULTS, SIL_DEFAULTS } from "./make.js";
import { detectUnits, unitsToHouses, drawDetection, detectSide, sideToParams, drawSide } from "./detect.js";
import { buildMenorah, layout, drawFacade, facadeImage, MENORAH_DEFAULTS, IMAGE_HOUSES, ROOFS, NICHES, WINDOWS, LIGHTS, STAIRS } from "./menorah.js";

export function createMaker({ $, toast, fmt, openBuffer }) {
  const root = $("maker");
  const fresh = () => ({ ...MENORAH_DEFAULTS, houses: IMAGE_HOUSES.map((h) => ({ ...h })) });
  let M = loadDesign() || fresh();
  let sel = 0, hitMap = [];
  const R = { ...RELIEF_DEFAULTS, mode: "relief" }, S = { ...SIL_DEFAULTS };
  const img = { relief: null, sil: null };
  let tab = "menorah", timer = null, busy = false, again = false, lastKey = "";

  const out = (id, v, u = "מ\"מ") => { const o = $(id); if (o) o.textContent = u ? `${fmt(v, v % 1 ? 1 : 0)} ${u}` : v; };
  function syncOutputs() {
    for (const k of ["width", "depth", "back", "candleD", "socket", "row", "plinth", "plinthOver"]) out(`o-${k}`, M[k]);
    out("o-hScale", `${M.hScale}%`, "");
    for (const k of ["roofScale", "nicheW", "nicheH", "pitSize"]) out(`o-${k}`, `${Math.round(M[k] * 100)}%`, "");
    out("o-pits", M.pits ? M.pits.toLocaleString("he-IL") : "בלי", "");
    root.querySelectorAll("[data-p]").forEach((i) => (i.value = M[i.dataset.p]));
    root.querySelectorAll("[data-t]").forEach((b) => b.classList.toggle("on", !!M[b.dataset.t]));
    root.querySelectorAll("[data-orient]").forEach((b) => b.classList.toggle("on", (b.dataset.orient === "stand") === M.stand));
    root.querySelectorAll("[data-light]").forEach((b) => b.classList.toggle("on", b.dataset.light === `${M.candleD},${M.socket}`));
    syncHouse();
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
    history.replaceState(null, "", t === "menorah" ? designURL() : `?make=${t}`);
    if (t !== "menorah" && !img[t]) return useSample(t);
    schedule(0);
  }

  // ---------- מחוונים ומתגים ----------
  root.querySelectorAll("[data-p]").forEach((i) => i.addEventListener("input", () => { M[i.dataset.p] = +i.value; syncOutputs(); schedule(); }));
  root.querySelectorAll("[data-rp]").forEach((i) => i.addEventListener("input", () => { R[i.dataset.rp] = +i.value; syncOutputs(); schedule(); }));
  root.querySelectorAll("[data-sp]").forEach((i) => i.addEventListener("input", () => { S[i.dataset.sp] = +i.value; syncOutputs(); drawSil(); schedule(); }));
  root.querySelectorAll("[data-t]").forEach((b) => b.addEventListener("click", () => {
    M[b.dataset.t] = !M[b.dataset.t]; syncOutputs(); schedule(0);
  }));
  root.querySelectorAll("[data-orient]").forEach((b) => b.addEventListener("click", () => { M.stand = b.dataset.orient === "stand"; syncOutputs(); schedule(0); }));
  root.querySelectorAll("[data-light]").forEach((b) => b.addEventListener("click", () => {
    [M.candleD, M.socket] = b.dataset.light.split(",").map(Number); syncOutputs(); schedule(0);
  }));
  root.querySelectorAll("[data-sub]").forEach((b) => b.addEventListener("click", () => {
    root.querySelectorAll("[data-sub]").forEach((x) => x.classList.toggle("on", x === b));
    root.querySelectorAll("[data-subpane]").forEach((p) => (p.hidden = p.dataset.subpane !== b.dataset.sub));
  }));

  // ---------- עורך הבית ----------
  const opts = { roof: ROOFS, niche: NICHES, win: WINDOWS, stairs: STAIRS, light: LIGHTS };
  root.querySelectorAll("[data-hs]").forEach((el) => {
    el.innerHTML = Object.entries(opts[el.dataset.hs]).map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
    el.addEventListener("change", () => {
      const h = M.houses[sel], k = el.dataset.hs;
      if (k === "light" && el.value === "shamash") M.houses.forEach((x) => { if (x.light === "shamash") x.light = "candle"; });
      h[k] = el.value;
      syncOutputs(); schedule(0);
    });
  });
  root.querySelectorAll("[data-h-r]").forEach((i) => i.addEventListener("input", () => {
    M.houses[sel][i.dataset.hR] = +i.value; syncHouse(); schedule();
  }));
  const num = (i) => M.houses.length - i; // מספור מימין לשמאל, כמו קריאה בעברית
  function syncHouse() {
    const h = M.houses[sel];
    if (!h) return;
    $("houseName").textContent = `בית ${num(sel)} מתוך ${M.houses.length}`;
    root.querySelectorAll("[data-hs]").forEach((el) => (el.value = h[el.dataset.hs]));
    root.querySelectorAll("[data-h-r]").forEach((i) => (i.value = h[i.dataset.hR]));
    const o = (k, v) => { const e = root.querySelector(`[data-ho="${k}"]`); if (e) e.textContent = v; };
    o("w", `${fmt(h.w, 1)}`); o("h", `${fmt(h.h, 1)}`); o("roofH", `${fmt(h.roofH, 1)}`);
    o("nw", `${Math.round(h.nw * 100)}%`); o("nh", `${fmt(h.nh, 1)}`); o("fz", `${fmt(h.fz, 1)}`);
    o("nx", h.nx === 0 ? "מרכז" : h.nx > 0 ? `ימינה ${Math.round(h.nx * 100)}%` : `שמאלה ${Math.round(-h.nx * 100)}%`);
    $("fzRow").hidden = M.aligned;
    root.querySelectorAll("[data-h]").forEach((b) => {
      const a = b.dataset.h;
      b.disabled = (a === "right" && sel === M.houses.length - 1) || (a === "left" && sel === 0) || (a === "del" && M.houses.length <= 2) || (a === "dup" && M.houses.length >= 14);
    });
    drawFacadeNow();
  }
  root.querySelectorAll("[data-h]").forEach((b) => b.addEventListener("click", () => {
    const a = b.dataset.h, H = M.houses;
    // השרטוט משמאל לימין: "ימינה" מגדיל את האינדקס
    if (a === "right" && sel < H.length - 1) { [H[sel], H[sel + 1]] = [H[sel + 1], H[sel]]; sel++; }
    if (a === "left" && sel > 0) { [H[sel], H[sel - 1]] = [H[sel - 1], H[sel]]; sel--; }
    if (a === "dup" && H.length < 14) { H.splice(sel + 1, 0, { ...H[sel], light: H[sel].light === "shamash" ? "candle" : H[sel].light }); sel++; }
    if (a === "del" && H.length > 2) { H.splice(sel, 1); sel = Math.min(sel, H.length - 1); }
    syncOutputs(); schedule(0);
  }));
  function drawFacadeNow() { hitMap = drawFacade($("facade"), M, sel); }
  $("facade").addEventListener("click", (e) => {
    const c = e.currentTarget, r = c.getBoundingClientRect(), x = ((e.clientX - r.left) / r.width) * c.width;
    const i = hitMap.findIndex(([a, b]) => x >= a && x <= b);
    if (i >= 0) {
      sel = i; syncHouse();
      root.querySelector('[data-sub="house"]').click();
    }
  });
  root.querySelectorAll("[data-m]").forEach((b) => b.addEventListener("click", async () => {
    const a = b.dataset.m;
    if (a === "image") { M = fresh(); sel = 0; toast("חזרה למידות שבתמונה", 1800); }
    if (a === "detect-sample") return detect(await loadImg("assets/hanukiya.webp"), "תמונת הדוגמה");
    if (a === "seed") M.seed = (M.seed * 7 + 13) % 99991;
    if (a === "shuffle") shuffle();
    if (a === "link") {
      const url = new URL(designURL(), location.href).href;
      try { await navigator.clipboard.writeText(url); toast("הקישור לעיצוב הועתק", 2200); }
      catch { prompt("הקישור לעיצוב:", url); }
      return;
    }
    syncOutputs(); schedule(0);
  }));
  // ---------- זיהוי מתמונה ----------
  async function detect(el, name) {
    const box = $("detectBox"), info = $("detectInfo");
    box.hidden = false;
    drawDetection($("detectPrev"), el, {});
    info.innerHTML = `<b>מזהה בתים ב"${name}"…</b> בדרך כלל 5 עד 20 שניות.`;
    root.querySelectorAll('[data-pick="detect"], [data-m="detect-sample"]').forEach((b) => (b.disabled = true));
    try {
      const det = await detectUnits(el);
      drawDetection($("detectPrev"), el, det);
      const { houses, added, seen } = unitsToHouses(det);
      M.houses = houses; M.aligned = true; sel = 0;
      const n = houses.length, num = (i) => n - i;
      const add = added.length ? ` <b>הושלם בקוד:</b> ${added.map((a) => `${a.what} בבית ${num(a.i)}`).join(", ")}, כדי שיהיו 8 נרות ושמש.` : "";
      info.innerHTML = `<b>זוהו ${n} בתים.</b> ${det.reading || ""}<br><span class="fact">בתמונה נראו ${seen.candles} נרות${seen.shamash ? " ושמש" : ""}.</span>${add} <span class="hint">המידות הן <b>הערכה</b> מהתמונה: בכתום גבולות הבתים, בלבן הנישות. מתקנים בעורך הבית. מנוע: ${det.engine === "claude" ? "Claude" : "Gemini"}.</span>`;
      syncOutputs(); schedule(0);
    } catch (e) {
      info.innerHTML = `<span class="bad">הזיהוי לא הצליח: ${e.message}</span> העיצוב הקודם נשאר.`;
    } finally {
      root.querySelectorAll('[data-pick="detect"], [data-m="detect-sample"]').forEach((b) => (b.disabled = false));
    }
  }

  // ---------- עומק מתמונה מהצד ----------
  // הגובה הכולל של החנוכייה כפי שהיא מעוצבת עכשיו, במ"מ: הנקודה הגבוהה ביותר בחזית
  function heightMm() {
    const L = layout(M);
    const zs = L.houses.flatMap((b) => [b.poly, ...b.extra].flat().map((p) => p[1]));
    return Math.max(...zs) * L.hs;
  }
  const sideBtns = () => root.querySelectorAll('[data-pick="side"], [data-pick="detect"], [data-m="detect-sample"]');
  async function side(el, name) {
    const box = $("detectBox"), info = $("detectInfo");
    box.hidden = false;
    drawSide($("detectPrev"), el, {});
    info.innerHTML = `<b>מודד עומק ב"${name}"…</b> בדרך כלל 5 עד 15 שניות.`;
    sideBtns().forEach((b) => (b.disabled = true));
    try {
      const det = await detectSide(el);
      drawSide($("detectPrev"), el, det);
      const H = heightMm(), before = M.depth;
      const r = sideToParams(det, H);
      M.depth = r.depth;
      if (det.plinth) { M.plinth = r.plinth; M.plinthOver = r.plinthOver; }
      if (M.back > M.depth - 6) M.back = Math.max(1.2, M.depth - 6);
      const warn = det.view === "oblique" ? ` <span class="bad">הצילום באלכסון, ולכן העומק כנראה גדול מהאמת.</span> כדאי לצלם ניצב לצד.` : "";
      const cl = r.clamped ? ` <span class="bad">נמדד ${fmt(r.raw.depth)} מ"מ, מחוץ לטווח, והוגבל ל-${r.depth}.</span>` : "";
      info.innerHTML = `<b>עומק ${r.depth} מ"מ</b> (היה ${before}).${det.plinth ? ` <b>בסיס ${fmt(r.plinth)} מ"מ</b>, בולט ${fmt(r.plinthOver)} מ"מ קדימה.` : ""} ${det.reading ? det.reading.replace(/[.\s]*$/, ".") : ""}${warn}${cl}`
        + `<br><span class="hint">איך נמדד: הגובה הכולל בעיצוב הוא <b>${fmt(H)} מ"מ</b>. היחס בין העומק לגובה בתמונה הופך אותו למ"מ. <b>הערכה</b>, לא מדידה: בכתום הגוף, בלבן הבסיס. מנוע: ${det.engine === "claude" ? "Claude" : "Gemini"}.</span>`;
      syncOutputs(); schedule(0);
    } catch (e) {
      info.innerHTML = `<span class="bad">המדידה לא הצליחה: ${e.message}</span> העומק הקודם נשאר.`;
    } finally {
      sideBtns().forEach((b) => (b.disabled = false));
    }
  }

  // וריאציה: אותם בתים, גגות, נישות וגבהים אחרים. 8 נרות ושמש נשמרים
  function shuffle() {
    const r = rng(Date.now() % 100000), pick = (o) => { const k = Object.keys(o); return k[(r() * k.length) | 0]; };
    M.houses = M.houses.map((h) => {
      const sh = h.light === "shamash";
      const n = { ...h, h: Math.max(28, Math.min(80, h.h * (0.8 + r() * 0.4))), roof: sh ? "flat" : pick(ROOFS),
        roofH: 4 + r() * 9, niche: sh ? "none" : ["rect", "arch", "gable"][(r() * 3) | 0], nw: 0.62 + r() * 0.25,
        nh: 18 + r() * 24, win: sh ? "slot" : ["none", "rect", "arch", "round"][(r() * 4) | 0], stairs: sh ? "none" : r() < 0.25 ? (r() < 0.5 ? "left" : "right") : "none" };
      if (sh) n.h = Math.max(...M.houses.map((x) => x.h)) * 1.25;
      return n;
    });
  }
  // העיצוב נשמר בקישור ובמכשיר
  function diff() {
    const d = {};
    for (const [k, v] of Object.entries(M)) if (k !== "houses" && v !== MENORAH_DEFAULTS[k]) d[k] = v;
    if (JSON.stringify(M.houses) !== JSON.stringify(IMAGE_HOUSES)) d.houses = M.houses.map((h) => Object.fromEntries(Object.entries(h).map(([k, v]) => [k, typeof v === "number" ? +v.toFixed(3) : v])));
    return d;
  }
  function designURL() {
    const d = diff();
    return Object.keys(d).length ? `?make=menorah&d=${encodeURIComponent(btoa(JSON.stringify(d)))}` : "?make=menorah";
  }
  function loadDesign() {
    try {
      const q = new URLSearchParams(location.search).get("d");
      const d = q ? JSON.parse(atob(q)) : JSON.parse(localStorage.getItem("madpeset.menorah") || "null");
      if (!d) return null;
      return { ...MENORAH_DEFAULTS, ...d, houses: (d.houses || IMAGE_HOUSES).map((h) => ({ ...IMAGE_HOUSES[0], ...h })) };
    } catch { return null; }
  }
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
    if (!f) return;
    const el = await loadImg(URL.createObjectURL(f));
    if (pickFor === "detect") return detect(el, f.name.replace(/\.[^.]+$/, ""));
    if (pickFor === "side") return side(el, f.name.replace(/\.[^.]+$/, ""));
    setImage(pickFor || tab, el, f.name.replace(/\.[^.]+$/, ""));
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
        pos = r.pos; name = `חנוכיית בתים ${Math.round(r.layout.W * r.layout.s)} מ"מ${M.stand ? " (עומדת)" : ""}`;
        extra = r.info;
        const nLights = M.houses.filter((h) => h.light === "candle").length;
        $("menorahInfo").innerHTML = `<b>${M.houses.length} בתים, ${nLights} נרות${M.houses.some((h) => h.light === "shamash") ? " ושמש" : ""}.</b> ${M.aligned ? `שורת הנרות בגובה <b>${fmt(r.layout.row * r.layout.hs)} מ"מ</b>.` : "כל נר בגובה הרצפה של הבית שלו."} ${r.info.some((c) => c.st === "bad") ? "<span class=\"bad\">יש בעיה בבקרה: לפרטים לוחצים על השורה האדומה.</span>" : ""}`;
        $("printInfo").innerHTML = M.stand ? "<b>עומדת:</b> התקרות של הנישות מודפסות באוויר, ויש יותר תליות. אפשר, עם גישור או תמיכות." : "<b>על הגב:</b> הגב על המשטח והנישות פתוחות למעלה. כמעט בלי תליות ובלי תמיכות.";
        try { localStorage.setItem("madpeset.menorah", JSON.stringify(diff())); } catch {}
        history.replaceState(null, "", designURL());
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
      const topic = tab === "menorah" ? "menorah" : tab === "relief" ? "relief" : "silhouette";
      await openBuffer(buffer, name, "stl", {}, { pos, extra, keepView, quiet: true, view, topic, design: tab === "menorah" ? designURL() : undefined });
      if (first) toast("נוצר. הבקרה ושכבות ההדפסה מוכנות", 2200);
    } catch (e) {
      console.error(e);
      toast(`היצירה נכשלה: ${e.message}`, 6000);
    } finally {
      busy = false;
      if (again) { again = false; schedule(0); }
    }
  }

  syncOutputs();
  return { show, get tab() { return tab; } };
}
