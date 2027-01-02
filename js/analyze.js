// ניתוח גאומטרי של רשת משולשים. הקלט: מערך מיקומים של משולשים נפרדים (x,y,z), Z למעלה, במ"מ.
// הקובץ בלי תלויות: רץ בדפדפן, ב-Worker וב-Node (הבדיקות ב-tests/analyze.test.mjs).

// דגלים לכל משולש, כדי לצבוע את הבעיה על המודל עצמו
export const F_OVERHANG = 1, F_CONTACT = 2, F_THIN = 4, F_STAIR = 8;

const COS45 = Math.cos(Math.PI / 4);
// שש הנחות אפשריות: איזה ציר פונה למעלה
export const ORIENTS = [
  { id: "z+", axis: 2, sign: 1, name: "כמו עכשיו" },
  { id: "z-", axis: 2, sign: -1, name: "הפוך, הראש למטה" },
  { id: "x+", axis: 0, sign: 1, name: "שוכב על הצד (ימין למעלה)" },
  { id: "x-", axis: 0, sign: -1, name: "שוכב על הצד (שמאל למעלה)" },
  { id: "y+", axis: 1, sign: 1, name: "שוכב על הגב" },
  { id: "y-", axis: 1, sign: -1, name: "שוכב על הפנים" },
];

function weld(pos, nVerts, min, tol) {
  const ids = new Int32Array(nVerts);
  let cap = 1; while (cap < nVerts * 2) cap <<= 1;
  const mask = cap - 1, table = new Int32Array(cap).fill(-1);
  const qx = new Int32Array(nVerts), qy = new Int32Array(nVerts), qz = new Int32Array(nVerts);
  const first = new Int32Array(nVerts); // האינדקס הראשון של כל קודקוד ייחודי
  const inv = 1 / tol;
  let nv = 0;
  for (let v = 0; v < nVerts; v++) {
    const x = Math.round((pos[v * 3] - min[0]) * inv), y = Math.round((pos[v * 3 + 1] - min[1]) * inv), z = Math.round((pos[v * 3 + 2] - min[2]) * inv);
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask;
    for (;;) {
      const id = table[h];
      if (id === -1) { table[h] = nv; qx[nv] = x; qy[nv] = y; qz[nv] = z; first[nv] = v; ids[v] = nv++; break; }
      if (qx[id] === x && qy[id] === y && qz[id] === z) { ids[v] = id; break; }
      h = (h + 1) & mask;
    }
  }
  return { ids, nv, first };
}

function find(p, i) { while (p[i] !== i) { p[i] = p[p[i]]; i = p[i]; } return i; }

export function analyze(pos, opt = {}) {
  const n = Math.floor(pos.length / 9);
  const deep = opt.deep !== false;
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < n * 9; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const min = [minX, minY, minZ], max = [maxX, maxY, maxZ];
  const size = [maxX - minX, maxY - minY, maxZ - minZ];
  const big = Math.max(...size, 1e-6);
  const tol = Math.max(1e-4, big * 1e-6);
  const { ids, nv, first } = weld(pos, n * 3, min, tol);

  const flags = new Uint8Array(n);
  const par = new Int32Array(nv); for (let i = 0; i < nv; i++) par[i] = i;
  const edges = new Map(); // קצה לא מכוון -> כמות * 16 + (איזון כיוון + 8)
  const floorTol = Math.max(0.05, size[2] * 1e-4);
  // לכל אחת משש ההנחות: גובה, תליות, מגע, ונפח התמיכות
  const ori = ORIENTS.map((o) => ({ ...o, height: size[o.axis], overhang: 0, contact: 0, support: 0 }));
  let vol = 0, area = 0, contact = 0, overhang = 0, degenerate = 0, stair = 0, support = 0;
  const cosStairLo = Math.cos((20 * Math.PI) / 180), cosStairHi = Math.cos((3 * Math.PI) / 180);

  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const ax = pos[o], ay = pos[o + 1], az = pos[o + 2];
    const bx = pos[o + 3], by = pos[o + 4], bz = pos[o + 5];
    const cx = pos[o + 6], cy = pos[o + 7], cz = pos[o + 8];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const wx = cx - ax, wy = cy - ay, wz = cz - az;
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const len = Math.hypot(nx, ny, nz);
    const a = len / 2;
    area += a;
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    if (a < 1e-10) degenerate++;
    else {
      const nn = [nx / len, ny / len, nz / len];
      for (const q of ori) {
        const down = -q.sign * nn[q.axis]; // 1 = פונה ישר למטה בהנחה הזו
        if (down <= COS45) continue;
        const k = q.axis, lo = q.sign > 0 ? min[k] : -max[k];
        const h0 = q.sign * pos[o + k] - lo, h1 = q.sign * pos[o + 3 + k] - lo, h2 = q.sign * pos[o + 6 + k] - lo;
        if (down > 0.99 && Math.max(h0, h1, h2) < floorTol) q.contact += a;
        else { q.overhang += a; q.support += a * down * ((h0 + h1 + h2) / 3); }
      }
      const down = -nn[2];
      const onFloor = Math.max(az, bz, cz) - minZ < floorTol;
      if (down > 0.99 && onFloor) { contact += a; flags[t] |= F_CONTACT; }
      else if (down > COS45) { overhang += a; support += a * down * ((az + bz + cz) / 3 - minZ); flags[t] |= F_OVERHANG; }
      else if (nn[2] > cosStairLo && nn[2] < cosStairHi) { stair += a; flags[t] |= F_STAIR; }
    }
    const i0 = ids[t * 3], i1 = ids[t * 3 + 1], i2 = ids[t * 3 + 2];
    const r0 = find(par, i0), r1 = find(par, i1); if (r0 !== r1) par[r1] = r0;
    const r2 = find(par, i2), r3 = find(par, i0); if (r2 !== r3) par[r2] = r3;
    for (let e = 0; e < 3; e++) {
      const p = e === 0 ? i0 : e === 1 ? i1 : i2, q = e === 0 ? i1 : e === 1 ? i2 : i0;
      if (p === q) continue;
      const key = p < q ? p * nv + q : q * nv + p;
      const cur = edges.get(key), dir = p < q ? 1 : -1;
      edges.set(key, cur === undefined ? 16 + 8 + dir : cur + 16 + dir);
    }
  }
  let open = 0, nonManifold = 0, flipped = 0;
  for (const v of edges.values()) {
    const c = v >> 4, d = (v & 15) - 8;
    if (c === 1) open++; else if (c > 2) nonManifold++; else if (d !== 0) flipped++;
  }

  const out = {
    triangles: n, vertices: nv, size, min, max,
    volume: vol, area, contact, overhang, degenerate, open, nonManifold, flipped,
    stair, support, orientations: ori, flags,
  };
  if (!deep) return out;

  // ---------- חלקים נפרדים בקובץ ----------
  const compOf = new Int32Array(n), rootIdx = new Map(), comps = [];
  for (let t = 0; t < n; t++) {
    const r = find(par, ids[t * 3]);
    let c = rootIdx.get(r);
    if (c === undefined) {
      c = comps.length; rootIdx.set(r, c);
      comps.push({ tris: 0, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], volume: 0, area: 0, contact: 0, cmin: [Infinity, Infinity], cmax: [-Infinity, -Infinity], mx: 0, my: 0, mz: 0 });
    }
    compOf[t] = c;
    const C = comps[c], o = t * 9;
    C.tris++;
    for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) {
      const x = pos[o + v * 3 + k];
      if (x < C.min[k]) C.min[k] = x; if (x > C.max[k]) C.max[k] = x;
    }
    const ax = pos[o], ay = pos[o + 1], az = pos[o + 2], bx = pos[o + 3], by = pos[o + 4], bz = pos[o + 5], cx = pos[o + 6], cy = pos[o + 7], cz = pos[o + 8];
    const v6 = (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    C.volume += v6; C.mx += v6 * (ax + bx + cx) / 4; C.my += v6 * (ay + by + cy) / 4; C.mz += v6 * (az + bz + cz) / 4;
    if (flags[t] & F_CONTACT) {
      const nxy = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      C.contact += Math.abs(nxy) / 2;
      for (let v = 0; v < 3; v++) for (let k = 0; k < 2; k++) {
        const x = pos[o + v * 3 + k];
        if (x < C.cmin[k]) C.cmin[k] = x; if (x > C.cmax[k]) C.cmax[k] = x;
      }
    }
  }
  for (const [i, C] of comps.entries()) {
    C.id = i;
    C.size = [C.max[0] - C.min[0], C.max[1] - C.min[1], C.max[2] - C.min[2]];
    C.com = Math.abs(C.volume) > 1e-9 ? [C.mx / C.volume, C.my / C.volume, C.mz / C.volume] : [(C.min[0] + C.max[0]) / 2, (C.min[1] + C.max[1]) / 2, (C.min[2] + C.max[2]) / 2];
    delete C.mx; delete C.my; delete C.mz;
    C.floating = C.min[2] - minZ > floorTol;
    C.dust = Math.abs(C.volume) < 1 && C.tris < 200 && Math.max(...C.size) < 2;
    // חתימה: חלקים זהים בצורתם מקבלים אותה חתימה, ונבדקים פעם אחת
    C.sig = `${C.tris}|${C.size.map((x) => x.toFixed(2)).join("x")}|${Math.abs(C.volume).toFixed(1)}`;
    // יציבות: מרכז הכובד מול שטח המגע, ויחס גובה לבסיס
    const hasC = C.contact > 0;
    const bw = hasC ? Math.min(C.cmax[0] - C.cmin[0], C.cmax[1] - C.cmin[1]) : 0;
    C.slender = bw > 0.5 ? C.size[2] / bw : hasC ? 99 : 0;
    C.tips = hasC && !C.floating && (C.com[0] < C.cmin[0] - 0.5 || C.com[0] > C.cmax[0] + 0.5 || C.com[1] < C.cmin[1] - 0.5 || C.com[1] > C.cmax[1] + 0.5);
  }
  out.compOf = compOf;
  out.components = comps;

  // ---------- אלמנטים שמתחילים באוויר: מינימום מקומי שאינו על המשטח ----------
  out.islands = findIslands(pos, n, ids, nv, first, comps, compOf, minZ, floorTol);

  // ---------- דפנות דקות: דגימת עובי פנימה מהמשטח ----------
  Object.assign(out, thinWalls(pos, n, min, size, flags, opt.nozzle || 0.4));

  // ---------- חתכים לגובה: פין, שקע, צוואר וקצה דק, לכל צורה פעם אחת ----------
  const bySig = new Map();
  for (const C of comps) {
    if (C.dust || C.tris < 8) continue;
    const g = bySig.get(C.sig); if (g) { g.count++; g.ids.push(C.id); } else bySig.set(C.sig, { comp: C, count: 1, ids: [C.id] });
  }
  const shapes = [...bySig.values()].sort((a, b) => b.comp.tris - a.comp.tris).slice(0, 40);
  const trisOf = new Map(shapes.map((s) => [s.comp.id, []]));
  for (let t = 0; t < n; t++) trisOf.get(compOf[t])?.push(t);
  out.shapes = shapes.map((s) => {
    const f = features(profile(pos, trisOf.get(s.comp.id), s.comp.min[2], s.comp.max[2]));
    return { id: s.comp.id, ids: s.ids, count: s.count, size: s.comp.size, ...f };
  });
  out.joints = matchJoints(out.shapes);
  return out;
}

function findIslands(pos, n, ids, nv, first, comps, compOf, minZ, floorTol) {
  const eps = Math.max(1e-3, floorTol * 0.1);
  const vz = new Float32Array(nv);
  for (let v = 0; v < nv; v++) vz[v] = pos[first[v] * 3 + 2];
  const flat = new Int32Array(nv); for (let i = 0; i < nv; i++) flat[i] = i;
  const lower = new Uint8Array(nv);
  for (let t = 0; t < n; t++) {
    for (let e = 0; e < 3; e++) {
      const a = ids[t * 3 + e], b = ids[t * 3 + ((e + 1) % 3)];
      if (a === b) continue;
      const d = vz[a] - vz[b];
      if (d > eps) lower[a] = 1; else if (d < -eps) lower[b] = 1;
      else { const ra = find(flat, a), rb = find(flat, b); if (ra !== rb) flat[rb] = ra; }
    }
  }
  const regLower = new Uint8Array(nv), down = new Float32Array(nv), up = new Float32Array(nv), regComp = new Int32Array(nv).fill(-1);
  for (let v = 0; v < nv; v++) if (lower[v]) regLower[find(flat, v)] = 1;
  for (let t = 0; t < n; t++) {
    const o = t * 9;
    const nz = (pos[o + 3] - pos[o]) * (pos[o + 7] - pos[o + 1]) - (pos[o + 4] - pos[o + 1]) * (pos[o + 6] - pos[o]);
    for (let e = 0; e < 3; e++) {
      const r = find(flat, ids[t * 3 + e]);
      if (regLower[r]) continue;
      if (nz < 0) down[r] -= nz; else up[r] += nz;
      regComp[r] = compOf[t];
    }
  }
  const list = [];
  let count = 0;
  for (let v = 0; v < nv; v++) {
    if (flat[v] !== v || regLower[v] || regComp[v] < 0) continue;
    if (vz[v] - minZ <= floorTol) continue;
    if (!(down[v] > up[v] && down[v] > 1e-4)) continue;
    const C = comps[regComp[v]];
    if (C.floating && vz[v] - C.min[2] <= floorTol) continue; // זה התחתית של חלק מרחף, נספר שם
    count++;
    if (list.length < 60) list.push([pos[first[v] * 3], pos[first[v] * 3 + 1], vz[v]]);
  }
  list.sort((a, b) => a[2] - b[2]);
  return { count, points: list };
}

// עובי דופן: מכל משולש נדגם יוצאת קרן פנימה, והמרחק עד הפאה שממול הוא העובי
function thinWalls(pos, n, min, size, flags, nozzle) {
  const T = 2.0, limit = nozzle * 2; // מתחת לשני קווי נחיר הדופן חלשה
  let cell = Math.max(T, Math.max(...size) / 56);
  let gx, gy, gz, start, items;
  for (let attempt = 0; attempt < 4; attempt++) {
    gx = Math.max(1, Math.ceil(size[0] / cell)); gy = Math.max(1, Math.ceil(size[1] / cell)); gz = Math.max(1, Math.ceil(size[2] / cell));
    const cnt = new Int32Array(gx * gy * gz + 1);
    let total = 0;
    const range = (t, k, g) => {
      const o = t * 9 + k, a = pos[o], b = pos[o + 3], c = pos[o + 6];
      const lo = Math.min(a, b, c), hi = Math.max(a, b, c);
      return [Math.max(0, Math.min(g - 1, Math.floor((lo - min[k]) / cell))), Math.max(0, Math.min(g - 1, Math.floor((hi - min[k]) / cell)))];
    };
    for (let t = 0; t < n; t++) {
      const [x0, x1] = range(t, 0, gx), [y0, y1] = range(t, 1, gy), [z0, z1] = range(t, 2, gz);
      total += (x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1);
      if (total > 12e6) break;
    }
    if (total > 12e6) { cell *= 2; continue; }
    for (let t = 0; t < n; t++) {
      const [x0, x1] = range(t, 0, gx), [y0, y1] = range(t, 1, gy), [z0, z1] = range(t, 2, gz);
      for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) cnt[(z * gy + y) * gx + x + 1]++;
    }
    for (let i = 1; i < cnt.length; i++) cnt[i] += cnt[i - 1];
    start = cnt; items = new Int32Array(total);
    const fill = new Int32Array(gx * gy * gz);
    for (let t = 0; t < n; t++) {
      const [x0, x1] = range(t, 0, gx), [y0, y1] = range(t, 1, gy), [z0, z1] = range(t, 2, gz);
      for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const c = (z * gy + y) * gx + x; items[start[c] + fill[c]++] = t; }
    }
    break;
  }
  if (!items) return { thin: { samples: 0, share: 0, min: null, limit } };
  const stepT = Math.max(1, Math.floor(n / 6000));
  let samples = 0, thinN = 0, minT = Infinity, areaAll = 0, areaThin = 0;
  const ci = (v, k, g) => Math.max(0, Math.min(g - 1, Math.floor((v - min[k]) / cell)));
  for (let t = 0; t < n; t += stepT) {
    const o = t * 9;
    const ax = pos[o], ay = pos[o + 1], az = pos[o + 2], bx = pos[o + 3], by = pos[o + 4], bz = pos[o + 5], cx = pos[o + 6], cy = pos[o + 7], cz = pos[o + 8];
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay), ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az), nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-6) continue; // משולש זעיר לא מייצג דופן
    nx /= len; ny /= len; nz /= len;
    const dx = -nx, dy = -ny, dz = -nz;
    const ox = (ax + bx + cx) / 3 + dx * 1e-3, oy = (ay + by + cy) / 3 + dy * 1e-3, oz = (az + bz + cz) / 3 + dz * 1e-3;
    const ex = ox + dx * T, ey = oy + dy * T, ez = oz + dz * T;
    const x0 = ci(Math.min(ox, ex), 0, gx), x1 = ci(Math.max(ox, ex), 0, gx), y0 = ci(Math.min(oy, ey), 1, gy), y1 = ci(Math.max(oy, ey), 1, gy), z0 = ci(Math.min(oz, ez), 2, gz), z1 = ci(Math.max(oz, ez), 2, gz);
    let best = Infinity;
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const c = (z * gy + y) * gx + x;
      for (let i = start[c]; i < start[c + 1]; i++) {
        const u = items[i]; if (u === t) continue;
        const p = u * 9;
        const e1x = pos[p + 3] - pos[p], e1y = pos[p + 4] - pos[p + 1], e1z = pos[p + 5] - pos[p + 2];
        const e2x = pos[p + 6] - pos[p], e2y = pos[p + 7] - pos[p + 1], e2z = pos[p + 8] - pos[p + 2];
        // הפאה שממול: הנורמל שלה פונה עם כיוון הקרן (הקרן יוצאת מהחומר דרכה)
        const mx = e1y * e2z - e1z * e2y, my = e1z * e2x - e1x * e2z, mz = e1x * e2y - e1y * e2x;
        const facing = (mx * dx + my * dy + mz * dz) / (Math.hypot(mx, my, mz) || 1);
        if (facing < 0.35) continue;
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-12) continue;
        const inv = 1 / det, tx = ox - pos[p], ty = oy - pos[p + 1], tz = oz - pos[p + 2];
        const uu = (tx * px + ty * py + tz * pz) * inv; if (uu < 0 || uu > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const vv = (dx * qx + dy * qy + dz * qz) * inv; if (vv < 0 || uu + vv > 1) continue;
        const d = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (d > 1e-4 && d < best) best = d;
      }
    }
    samples++; areaAll += len;
    if (best < T) {
      if (best < minT) minT = best;
      if (best < limit - 0.02) { thinN++; areaThin += len; flags[t] |= F_THIN; } // 0.02: שגיאת עיגול בדופן שתוכננה בדיוק על הסף
    }
  }
  return { thin: { samples, share: areaAll ? areaThin / areaAll : 0, count: thinN, min: Number.isFinite(minT) ? minT : null, limit } };
}

// חתכים אופקיים של חלק אחד: בכל גובה, הלולאות הסגורות עם שטח חתום (חיובי: חומר, שלילי: חור)
export function profile(pos, tris, z0, z1) {
  const H = z1 - z0;
  const step = Math.min(2, Math.max(0.2, H / 140));
  const K = Math.max(1, Math.floor(H / step));
  const segs = Array.from({ length: K }, () => []);
  const zAt = (k) => z0 + (k + 0.5) * step + 1e-5;
  for (const t of tris) {
    const o = t * 9;
    const zs = [pos[o + 2], pos[o + 5], pos[o + 8]];
    const lo = Math.min(zs[0], zs[1], zs[2]), hi = Math.max(zs[0], zs[1], zs[2]);
    if (hi - lo < 1e-9) continue;
    const k0 = Math.max(0, Math.ceil((lo - z0 - 1e-5) / step - 0.5)), k1 = Math.min(K - 1, Math.floor((hi - z0 - 1e-5) / step - 0.5));
    if (k1 < k0) continue;
    const nx = (pos[o + 4] - pos[o + 1]) * (pos[o + 8] - pos[o + 2]) - (pos[o + 5] - pos[o + 2]) * (pos[o + 7] - pos[o + 1]);
    const ny = (pos[o + 5] - pos[o + 2]) * (pos[o + 6] - pos[o]) - (pos[o + 3] - pos[o]) * (pos[o + 8] - pos[o + 2]);
    for (let k = k0; k <= k1; k++) {
      const z = zAt(k);
      const pts = [];
      for (let e = 0; e < 3; e++) {
        let i = e, j = (e + 1) % 3;
        if (zs[i] > zs[j]) { const s = i; i = j; j = s; } // תמיד מהנמוך לגבוה, כדי ששני משולשים שכנים יחשבו אותה נקודה
        if (!(zs[i] < z && zs[j] >= z)) continue;
        const f = (z - zs[i]) / (zs[j] - zs[i]);
        pts.push(pos[o + i * 3] + f * (pos[o + j * 3] - pos[o + i * 3]), pos[o + i * 3 + 1] + f * (pos[o + j * 3 + 1] - pos[o + i * 3 + 1]));
      }
      if (pts.length !== 4) continue;
      // כיוון: החומר משמאל לקטע (נגד כיוון השעון סביב חומר)
      if ((pts[2] - pts[0]) * -ny + (pts[3] - pts[1]) * nx < 0) segs[k].push(pts[2], pts[3], pts[0], pts[1]);
      else segs[k].push(pts[0], pts[1], pts[2], pts[3]);
    }
  }
  const key = (x, y) => (Math.round(x * 1e4) + 4e6) * 1e7 + (Math.round(y * 1e4) + 4e6);
  const slices = [];
  for (let k = 0; k < K; k++) {
    const s = segs[k], m = s.length / 4;
    const from = new Map();
    for (let i = 0; i < m; i++) { const q = key(s[i * 4], s[i * 4 + 1]); const a = from.get(q); if (a === undefined) from.set(q, i); else if (typeof a === "number") from.set(q, [a, i]); else a.push(i); }
    const used = new Uint8Array(m), loops = [];
    let openChains = 0;
    for (let i = 0; i < m; i++) {
      if (used[i]) continue;
      let a2 = 0, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, cur = i, closed = false, guard = 0;
      const sx = s[i * 4], sy = s[i * 4 + 1];
      while (cur !== undefined && !used[cur] && guard++ < m + 2) {
        used[cur] = 1;
        const px = s[cur * 4], py = s[cur * 4 + 1], qx = s[cur * 4 + 2], qy = s[cur * 4 + 3];
        a2 += px * qy - qx * py;
        if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
        if (Math.abs(qx - sx) < 2e-4 && Math.abs(qy - sy) < 2e-4) { closed = true; break; }
        const nx2 = from.get(key(qx, qy));
        cur = nx2 === undefined ? undefined : typeof nx2 === "number" ? nx2 : nx2.find((j) => !used[j]);
      }
      if (!closed) { openChains++; continue; }
      if (Math.abs(a2) < 1e-4) continue;
      loops.push({ area: a2 / 2, x0, x1, y0, y1 });
    }
    let areaSum = 0, X0 = Infinity, X1 = -Infinity, Y0 = Infinity, Y1 = -Infinity, solids = 0;
    for (const L of loops) {
      areaSum += L.area;
      if (L.area > 0) { solids++; if (L.x0 < X0) X0 = L.x0; if (L.x1 > X1) X1 = L.x1; if (L.y0 < Y0) Y0 = L.y0; if (L.y1 > Y1) Y1 = L.y1; }
    }
    slices.push({ z: zAt(k) - z0, area: Math.max(0, areaSum), loops, solids, open: openChains, w: solids ? X1 - X0 : 0, d: solids ? Y1 - Y0 : 0, cx: (X0 + X1) / 2, cy: (Y0 + Y1) / 2 });
  }
  return { step, K, H, slices };
}

// מה החתכים מספרים: פין בראש, שקע בתחתית, צוואר צר וקצה דק
export function features(pr) {
  const { step, K, H, slices: S } = pr;
  const out = { height: H, pin: null, socket: null, neck: null, tip: null };
  if (K < 6) return out;
  const r2 = (x) => Math.round(x * 100) / 100;

  // פין: קטע צר בראש, שמתחתיו הגוף מתרחב בבת אחת
  const kr = K - 1 - Math.max(1, Math.round(1.5 / step));
  if (kr > 2 && S[kr].area > 0.5) {
    const A = S[kr].area;
    let j = kr, base = -1;
    for (; j >= 0; j--) {
      if (S[j].area > 1.6 * A) { base = j; break; }
      if (S[j].area > 1.35 * A || S[j].area < 0.55 * A) break;
    }
    const h = base >= 0 ? (K - 1 - base) * step : 0;
    if (base >= 0 && h >= 2 && h <= 0.7 * H && A < 0.45 * S[base].area) {
      const bb = S[kr];
      out.pin = { w: r2(bb.w), d: r2(bb.d), h: r2(h), area: r2(A), fill: r2(A / Math.max(bb.w * bb.d, 1e-6)), taper: S[K - 1].area < 0.9 * A };
    }
  }

  // שקע: חור שפתוח בתחתית ונסגר בגובה
  const holes0 = (S[0].loops || []).filter((L) => L.area < -0.5).sort((a, b) => a.area - b.area);
  if (holes0.length) {
    const h0 = holes0[0];
    const cx = (h0.x0 + h0.x1) / 2, cy = (h0.y0 + h0.y1) / 2;
    let k = 0, minA = -h0.area;
    for (; k < K; k++) {
      const L = S[k].loops.find((q) => q.area < -0.3 && cx > q.x0 && cx < q.x1 && cy > q.y0 && cy < q.y1);
      if (!L) break;
      if (-L.area < minA) minA = -L.area;
    }
    const depth = k * step;
    if (depth >= 1.5) out.socket = { w: r2(h0.x1 - h0.x0), d: r2(h0.y1 - h0.y0), depth: r2(Math.min(depth, H)), area: r2(-h0.area), through: k >= K, ribs: minA < -h0.area * 0.985, count: holes0.length };
  }

  // צוואר: חתך צר שמעליו ומתחתיו יש הרבה יותר חומר
  const lo = Math.max(1, Math.round(1 / step)), hi = K - 1 - Math.max(1, Math.round(1 / step));
  const above = new Float64Array(K + 1), below = new Float64Array(K + 1);
  for (let k = K - 1; k >= 0; k--) above[k] = Math.max(above[k + 1], S[k].area);
  for (let k = 0; k < K; k++) below[k + 1] = Math.max(below[k], S[k].area);
  let best = -1;
  for (let k = lo; k <= hi; k++) {
    const a = S[k].area;
    if (a < 0.5 || a > 40) continue;
    if (above[k + 1] >= 2.5 * a && below[k] >= 2.5 * a && (best < 0 || a < S[best].area)) best = k;
  }
  if (best >= 0) out.neck = { z: r2(S[best].z), area: r2(S[best].area), w: r2(Math.min(S[best].w, S[best].d)) };

  // קצה דק: השכבות האחרונות קטנות מאוד, והפלסטיק לא מספיק להתקרר
  const kt = Math.max(0, K - Math.max(2, Math.round(2 / step)));
  let topA = 0; for (let k = kt; k < K; k++) topA += S[k].area; topA /= K - kt;
  if (H > 15 && topA > 0.01 && topA < 12 && !out.pin) out.tip = { area: r2(topA) };

  // איים: כמה גופים נפרדים יש בשכבה העמוסה ביותר (יותר קפיצות של הנחיר, יותר חוטים)
  out.maxIslands = S.reduce((m, s) => Math.max(m, s.solids), 0);
  return out;
}

// התאמה בין פין לשקע. כללי אצבע להדפסת FDM בנחיר 0.4, לא מדידה של ההדפסה עצמה
export function fit(pin, socket) {
  const a = Math.min((socket.w - pin.w) / 2, (socket.d - pin.d) / 2);
  const b = Math.min((socket.w - pin.d) / 2, (socket.d - pin.w) / 2);
  const clear = Math.round(Math.max(a, b) * 100) / 100;
  const engage = Math.round(Math.min(pin.h, socket.depth) * 100) / 100;
  let st, text;
  if (clear < 0.04) { st = "bad"; text = "לא ייכנס: אין מרווח"; }
  else if (clear < 0.12) { st = "warn"; text = "הדוק מאוד: יידרש שיוף או פטיש גומי"; }
  else if (clear <= 0.3) { st = "ok"; text = socket.ribs ? "נכנס בלחיצה ומחזיק: צלעות הלחיצה תופסות" : clear <= 0.2 ? "נכנס בלחיצה קלה ומחזיק בחיכוך" : "נכנס חלק. בהרמה עלול להישלף: טיפת דבק מקבעת"; if (!socket.ribs && clear > 0.2) st = "warn"; }
  else { st = socket.ribs && clear <= 0.45 ? "warn" : "bad"; text = "רופף: יתפרק כשמרימים. צריך דבק, או להקטין את המרווח ל-0.2 מ\"מ"; }
  const notes = [];
  let weak = false;
  if (engage < 4) { weak = true; notes.push(`האחיזה קצרה (${engage} מ"מ): מתחת ל-4 מ"מ החלק מתנדנד`); }
  const thin = Math.min(pin.w, pin.d);
  if (thin < 3.5 && pin.h > 1.5 * thin) { weak = true; notes.push(`פין דק (${thin} מ"מ) שמודפס עומד: נשבר בין השכבות בכיפוף`); }
  // פין ארוך מהשקע הוא לפעמים כוונה (רווח מתוכנן בין החלקים), ולכן רק מציינים
  if (pin.h > socket.depth + 0.3) notes.push(`הפין ארוך מהשקע ב-${(pin.h - socket.depth).toFixed(1)} מ"מ: זה הרווח שיישאר בין החלקים`);
  if (st === "ok" && weak) st = "warn";
  return { clear, engage, st, text, notes };
}

function matchJoints(shapes) {
  const pins = shapes.filter((s) => s.pin), sockets = shapes.filter((s) => s.socket && !s.socket.through);
  const pairs = [];
  for (const s of sockets) {
    let best = null;
    for (const p of pins) {
      if (p.id === s.id && !(p.count > 1)) continue;
      const f = fit(p.pin, s.socket);
      if (f.clear < -1.5 || f.clear > 3) continue;
      const score = Math.abs(f.clear - 0.2);
      if (!best || score < best.score) best = { score, pinId: p.id, socketId: s.id, pin: p.pin, socket: s.socket, ...f };
    }
    if (best) pairs.push(best);
  }
  return { pins: pins.length, sockets: sockets.length, pairs };
}

// ערכה של משקל וזמן. הנחות מפורשות, לא תוכנת חיתוך.
export function estimate(a, { infill = 0.15, density = 1.24, shell = 1.2, flow = 12, layer = 0.2, supports = false, supportDensity = 0.15 } = {}) {
  const V = Math.abs(a.volume); // מ"מ מעוקב
  const shellV = Math.min(V, a.area * shell);
  const sup = supports ? (a.support || 0) * supportDensity : 0;
  const used = shellV + (V - shellV) * infill + sup;
  const grams = used / 1000 * density;
  // הספיקה נקבעה לשכבה של 0.2. שכבה דקה יותר מאטה באותו יחס
  const hours = used / (flow * Math.min(1.4, layer / 0.2)) / 3600 * 1.6; // 1.6: תנועות סרק, האטות ושכבה ראשונה
  return { grams, hours, used, supportGrams: sup / 1000 * density };
}
