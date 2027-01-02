// סידור חלקים על פלטה, במדפים: מהעמוק לרדוד, ממלאים שורה ועוברים לבאה.
// הקלט: [{ w, d, n, ref }] במ"מ. הפלט: מיקום הפינה של כל עותק, וכמה לא נכנסו.
export const MARGIN = 15, GAP = 8;

export function pack(items, bed, { margin = MARGIN, gap = GAP } = {}) {
  const all = [];
  for (const it of items) for (let k = 0; k < (it.n || 1); k++) all.push({ w: it.w, d: it.d, ref: it.ref });
  all.sort((a, b) => b.d - a.d || b.w - a.w);
  const placed = [];
  let x = margin, y = margin, shelf = 0, left = 0, full = false;
  for (const it of all) {
    if (full) { left++; continue; }
    if (it.w > bed.w - 2 * margin + 1e-6) { left++; continue; }
    if (x + it.w > bed.w - margin + 1e-6) { x = margin; y += shelf + gap; shelf = 0; }
    if (y + it.d > bed.d - margin + 1e-6) { left++; if (x === margin) full = true; continue; }
    placed.push({ x, y, w: it.w, d: it.d, ref: it.ref });
    x += it.w + gap; shelf = Math.max(shelf, it.d);
  }
  const usedD = placed.reduce((m, p) => Math.max(m, p.y + p.d), 0);
  const area = placed.reduce((s, p) => s + p.w * p.d, 0);
  return { placed, left, total: all.length, usedD, fill: area / (bed.w * bed.d) };
}
