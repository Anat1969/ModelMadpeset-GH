// זיהוי בתים מתמונה: התמונה נשלחת לפונקציה madpeset-detect (Gemini, ו-Claude כגיבוי),
// שמחזירה גבולות כשברים מגודל התמונה. כאן הם הופכים למידות במ"מ, לפי רוחב כולל של 240 מ"מ.
// המודל רק רואה. המידות, ההשלמה ל-8 נרות ושמש, והבדיקות מחושבות כאן, בקוד.

const FN = "https://ktqmwpbzcnzkhjskqisy.supabase.co/functions/v1/madpeset-detect";
const KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imt0cW13cGJ6Y256a2hqc2txaXN5Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTAxODM4OTgsImV4cCI6MjEwNTc1OTg5OH0.uPKn4hrLk16jhDoajMjPl4OmV5j1b3bMIECVmOdhWGI";

function toJpeg(img, maxSide = 1280) {
  const r = Math.min(1, maxSide / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * r); c.height = Math.round(img.height * r);
  const g = c.getContext("2d");
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0, c.width, c.height);
  return { data: c.toDataURL("image/jpeg", 0.86).split(",")[1], w: c.width, h: c.height };
}

export async function detectUnits(img, mode) {
  const j = toJpeg(img);
  const r = await fetch(FN, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: KEY, Authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ image: j.data, ...(mode ? { mode } : {}) }),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `הזיהוי נכשל (${r.status})`);
  return { ...d, w: j.w, h: j.h };
}

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };

// מהיחידות שזוהו לבתים של המחולל. מחזיר גם מה הושלם, כדי לכתוב זאת במפורש
export function unitsToHouses(det, { complete = true } = {}) {
  const U = det.units || [];
  if (!U.length) throw new Error(det.reading || "לא זוהו בתים בתמונה");
  const W = det.w, H = det.h;
  const ground = median(U.map((u) => u.ground));
  const k = 240 / U.reduce((a, u) => a + (u.x1 - u.x0) * W, 0); // מ"מ לפיקסל
  const houses = U.map((u) => {
    const wpx = (u.x1 - u.x0) * W;
    const w = wpx * k;
    const h = clamp((ground - u.wall) * H * k, 15, 120);
    let roofH = Math.max(0, (u.wall - u.top) * H * k);
    if (u.roof !== "flat" && roofH < 2) roofH = w * (u.roof === "barrel" || u.roof === "dome" ? 0.25 : 0.22); // הגג זוהה, הגובה לא: הערכה
    const hasNiche = u.niche !== "none" && u.nx1 > u.nx0 && u.ny1 > u.ny0;
    const nwf = hasNiche ? clamp((u.nx1 - u.nx0) / (u.x1 - u.x0), 0.3, 0.95) : 0.6;
    const slack = ((u.x1 - u.x0) - (u.nx1 - u.nx0)) / 2;
    const off = (u.nx0 + u.nx1) / 2 - (u.x0 + u.x1) / 2;
    return {
      w: clamp(w, 10, 60), h, roof: u.roof, roofH: clamp(roofH, 0, 25),
      niche: hasNiche ? u.niche : "none", nw: nwf,
      nh: hasNiche ? clamp((u.ny1 - u.ny0) * H * k, 6, 90) : 20,
      nx: hasNiche && slack > 0.002 ? clamp(off / slack, -1, 1) : 0,
      fz: hasNiche ? clamp((ground - u.ny1) * H * k, 0, 60) : 11,
      stairs: hasNiche ? u.stairs : "none", win: u.window, light: u.light,
      _seen: u.light,
    };
  });
  // שמש אחד לכל היותר: הגבוה מבין אלה שזוהו כשמש
  const tallest = (list) => list.reduce((a, b) => (b.h + b.roofH > a.h + a.roofH ? b : a));
  const sh = houses.filter((h) => h.light === "shamash");
  if (sh.length > 1) { const keep = tallest(sh); sh.forEach((h) => { if (h !== keep) h.light = "candle"; }); }
  const added = [];
  if (complete) {
    if (!houses.some((h) => h.light === "shamash")) { const t = tallest(houses); t.light = "shamash"; added.push({ i: houses.indexOf(t), what: "שמש" }); }
    let candles = houses.filter((h) => h.light === "candle").length;
    // נר בבית עם נישה ובלי אור, משמאל לימין, עד 8
    for (const h of houses) {
      if (candles >= 8) break;
      if (h.light === "none" && h.niche !== "none") { h.light = "candle"; candles++; added.push({ i: houses.indexOf(h), what: "נר" }); }
    }
  }
  houses.forEach((h) => delete h._seen);
  return { houses, added, seen: { candles: U.filter((u) => u.light === "candle").length, shamash: U.some((u) => u.light === "shamash") } };
}

// התמונה, ועליה מה שזוהה: גבולות הבתים, קו הקרקע והנישות. כדי לבדוק בעין את מה שהמודל ראה
export function drawDetection(canvas, img, det) {
  const g = canvas.getContext("2d");
  const r = Math.min(canvas.width / img.width, canvas.height / img.height);
  const w = img.width * r, h = img.height * r, ox = (canvas.width - w) / 2, oy = (canvas.height - h) / 2;
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.drawImage(img, ox, oy, w, h);
  g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(ox, oy, w, h);
  const X = (f) => ox + f * w, Y = (f) => oy + f * h;
  g.lineWidth = 2;
  (det.units || []).forEach((u, i) => {
    g.strokeStyle = "#ff7a1a";
    g.beginPath(); g.moveTo(X(u.x0), Y(u.ground)); g.lineTo(X(u.x0), Y(u.wall));
    if (u.roof === "gable") g.lineTo(X((u.x0 + u.x1) / 2), Y(u.top)), g.lineTo(X(u.x1), Y(u.wall));
    else if (u.roof === "shed") g.lineTo(X(u.x1), Y(u.top));
    else g.lineTo(X(u.x1), Y(u.wall));
    g.lineTo(X(u.x1), Y(u.ground)); g.stroke();
    if (u.niche !== "none" && u.nx1 > u.nx0) {
      g.strokeStyle = "#fff"; g.setLineDash([4, 3]);
      g.strokeRect(X(u.nx0), Y(u.ny0), X(u.nx1) - X(u.nx0), Y(u.ny1) - Y(u.ny0));
      g.setLineDash([]);
    }
    g.fillStyle = "#fff"; g.font = "bold 12px Heebo, sans-serif"; g.textAlign = "center";
    g.fillText(String((det.units.length - i)), X((u.x0 + u.x1) / 2), Y(u.ground) + 14);
  });
}

// ---------- עומק מתמונה מהצד ----------
// התמונה מהצד נותנת יחס: עומק לגובה. הגובה כבר ידוע מהחזית (heightMm), ולכן העומק יוצא במ"מ.
// הנחה: הצילום ניצב לצד. בצילום אלכסוני העומק נראה גדול מדי, ולכן הקוד מזהיר ולא מתקן.
export const detectSide = (img) => detectUnits(img, "side");
export function sideToParams(det, heightMm) {
  if (det.view === "none") throw new Error(det.reading || "לא נמצא גוף בתמונה");
  if (det.view === "front") throw new Error("זו תמונה של החזית. לעומק צריך תמונה מהצד, מקצה החנוכייה");
  const W = det.w, H = det.h;
  const hpx = (det.ground - det.top) * H;
  if (hpx < 20) throw new Error("הגוף קטן מדי בתמונה כדי למדוד");
  const k = heightMm / hpx; // מ"מ לפיקסל, לפי הגובה
  const depthRaw = Math.abs(det.x_back - det.x_front) * W * k;
  let plinthRaw = det.plinth ? Math.max(0, (det.ground - det.plinth_top) * H * k) : 0;
  if (plinthRaw < 1) { det.plinth = false; plinthRaw = 0; } // בסיס שנראה אבל בלי גובה מדיד: לא נוגעים בבסיס
  const dir = det.front_side === "left" ? -1 : 1; // הבליטה של הבסיס קדימה, מעבר לחזית
  const overRaw = det.plinth ? Math.max(0, (det.plinth_front - det.x_front) * W * dir * k) : 0;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const depth = clamp(Math.round(depthRaw), 16, 60);
  const plinth = det.plinth ? clamp(Math.round(plinthRaw * 2) / 2, 0, 10) : 0;
  const plinthOver = det.plinth ? clamp(Math.round(overRaw * 2) / 2, 0, 8) : 3;
  return { depth, plinth, plinthOver, raw: { depth: depthRaw, plinth: plinthRaw, over: overRaw }, clamped: depth !== Math.round(depthRaw) };
}
export function drawSide(canvas, img, det) {
  const g = canvas.getContext("2d");
  const r = Math.min(canvas.width / img.width, canvas.height / img.height);
  const w = img.width * r, h = img.height * r, ox = (canvas.width - w) / 2, oy = (canvas.height - h) / 2;
  g.clearRect(0, 0, canvas.width, canvas.height);
  g.drawImage(img, ox, oy, w, h);
  g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(ox, oy, w, h);
  if (det.x_front == null) return;
  const X = (f) => ox + f * w, Y = (f) => oy + f * h;
  g.lineWidth = 2; g.strokeStyle = "#ff7a1a";
  const xa = Math.min(det.x_front, det.x_back), xb = Math.max(det.x_front, det.x_back);
  g.strokeRect(X(xa), Y(det.top), X(xb) - X(xa), Y(det.plinth ? det.plinth_top : det.ground) - Y(det.top));
  if (det.plinth) {
    g.strokeStyle = "#fff"; g.setLineDash([4, 3]);
    const pa = Math.min(det.plinth_front, xa), pb = Math.max(det.plinth_front, xb);
    g.strokeRect(X(pa), Y(det.plinth_top), X(pb) - X(pa), Y(det.ground) - Y(det.plinth_top));
    g.setLineDash([]);
  }
  // חץ העומק, וסימן החזית
  const yA = Y(det.top) - 10;
  g.strokeStyle = "#fff"; g.beginPath(); g.moveTo(X(xa), yA); g.lineTo(X(xb), yA); g.stroke();
  g.fillStyle = "#fff"; g.font = "bold 12px Heebo, sans-serif"; g.textAlign = "center";
  g.fillText("עומק", (X(xa) + X(xb)) / 2, yA - 5);
  g.fillText("חזית", X(det.x_front), Y(det.ground) + 14);
}
