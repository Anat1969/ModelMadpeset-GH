// ניתוח גאומטרי של רשת משולשים. הקלט: מערך מיקומים של משולשים נפרדים (x,y,z), Z למעלה, במ"מ.

export function analyze(pos) {
  const n = pos.length / 9;
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < pos.length; i += 3) {
    const x = pos[i], y = pos[i + 1], z = pos[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  const size = [maxX - minX, maxY - minY, maxZ - minZ];
  const tol = Math.max(1e-4, Math.max(...size) * 1e-6);

  // ריתוך קודקודים לפי מיקום, כדי לספור קצוות
  const ids = new Int32Array(n * 3);
  const map = new Map();
  let nv = 0;
  for (let v = 0; v < n * 3; v++) {
    const k = Math.round(pos[v * 3] / tol) + "," + Math.round(pos[v * 3 + 1] / tol) + "," + Math.round(pos[v * 3 + 2] / tol);
    let id = map.get(k);
    if (id === undefined) { id = nv++; map.set(k, id); }
    ids[v] = id;
  }

  let vol = 0, area = 0, contact = 0, overhang = 0, degenerate = 0;
  const edges = new Map(); // מפתח לא מכוון -> [כמות, איזון כיוון]
  const cos45 = Math.cos(Math.PI / 4);
  const floorTol = Math.max(0.05, size[2] * 1e-4);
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
    if (a < 1e-10) { degenerate++; }
    else {
      const down = -nz / len; // 1 = פונה ישר למטה
      const onFloor = Math.max(az, bz, cz) - minZ < floorTol;
      if (down > 0.99 && onFloor) contact += a;
      else if (down > cos45) overhang += a;
    }
    const i0 = ids[t * 3], i1 = ids[t * 3 + 1], i2 = ids[t * 3 + 2];
    for (const [p, q] of [[i0, i1], [i1, i2], [i2, i0]]) {
      if (p === q) continue;
      const key = p < q ? p * nv + q : q * nv + p;
      const e = edges.get(key);
      const dir = p < q ? 1 : -1;
      if (e) { e[0]++; e[1] += dir; } else edges.set(key, [1, dir]);
    }
  }
  let open = 0, nonManifold = 0, flipped = 0;
  for (const [c, d] of edges.values()) {
    if (c === 1) open++;
    else if (c > 2) nonManifold++;
    else if (d !== 0) flipped++;
  }
  return {
    triangles: n, vertices: nv, size, min: [minX, minY, minZ], max: [maxX, maxY, maxZ],
    volume: vol, area, contact, overhang, degenerate, open, nonManifold, flipped,
  };
}

// ערכה של משקל וזמן. הנחות מפורשות, לא תוכנת חיתוך.
export function estimate(a, { infill = 0.15, density = 1.24, shell = 1.2, flow = 12 } = {}) {
  const V = Math.abs(a.volume); // מ"מ מעוקב
  const shellV = Math.min(V, a.area * shell);
  const used = shellV + (V - shellV) * infill;
  const grams = used / 1000 * density;
  const hours = used / flow / 3600 * 1.6; // 1.6: תנועות סרק, האטות ושכבה ראשונה
  return { grams, hours, used };
}
