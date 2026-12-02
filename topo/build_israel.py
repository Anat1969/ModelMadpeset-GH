#!/usr/bin/env python3
"""מחולל מודל טופוגרפי של ארץ ישראל להדפסה תלת־ממדית.

מקור גובה: אריחי Terrarium הפתוחים (AWS Terrain Tiles, מבוססי SRTM ו-ETOPO1).
פלט: STL בינארי בשתי גרסאות, תבליט רציף ומדרגות שכבה, וקובץ JSON עם הפרמטרים.

הנוסחה (פירוט ב-topo/SCALE.md):
  קנה מידה אופקי  S = 1:2,000,000      -> 1 מ"מ במודל = 2 ק"מ
  רשת הדגימה      0.5 מ"מ              -> תא אחד = 1 ק"מ בשטח
  גובה            k = 0.01 מ"מ למטר    -> 1 מ"מ = 100 מ', הגזמה אנכית x20
  z(h) = base + (h - h_min) * k
"""
import io, json, math, struct, sys, urllib.request, os
from pathlib import Path
import numpy as np
from PIL import Image

# ---------- פרמטרים ----------
BBOX = dict(lat_min=29.48, lat_max=33.30, lon_min=34.22, lon_max=35.92)
SCALE = 2_000_000          # 1:S
CELL_MM = 0.5              # רשת הדגימה במודל
K_MM_PER_M = 0.01          # 1 מ"מ = 100 מ'
BASE_MM = 2.0              # עובי בסיס מתחת לנקודה הנמוכה ביותר
H_MIN = -430.0             # ים המלח, הנקודה היבשתית הנמוכה בעולם
CONTOUR_M = 100            # מרווח קווי גובה בגרסת השכבות
LAYER_MM = 0.2             # גובה שכבת הדפסה
ZOOM = 9

OUT = Path(__file__).resolve().parent.parent / "models"
CACHE = Path(os.environ.get("TOPO_CACHE", "/tmp/terrarium"))


def tile_xy(lat, lon, z):
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n
    return x, y


def fetch_tile(z, x, y):
    CACHE.mkdir(parents=True, exist_ok=True)
    p = CACHE / f"{z}_{x}_{y}.png"
    if not p.exists():
        url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
        p.write_bytes(urllib.request.urlopen(url, timeout=60).read())
    a = np.asarray(Image.open(p).convert("RGB"), dtype=np.float64)
    return a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768


def mosaic():
    x0, y0 = tile_xy(BBOX["lat_max"], BBOX["lon_min"], ZOOM)
    x1, y1 = tile_xy(BBOX["lat_min"], BBOX["lon_max"], ZOOM)
    xs = range(int(x0), int(x1) + 1)
    ys = range(int(y0), int(y1) + 1)
    rows = [np.hstack([fetch_tile(ZOOM, x, y) for x in xs]) for y in ys]
    return np.vstack(rows), xs.start, ys.start


def sample(dem, tx0, ty0, lat, lon):
    """דגימה בילינארית של הפסיפס בקואורדינטות גאוגרפיות."""
    px, py = tile_xy(lat, lon, ZOOM)
    fx = (px - tx0) * 256 - 0.5
    fy = (py - ty0) * 256 - 0.5
    ix = np.clip(np.floor(fx).astype(int), 0, dem.shape[1] - 2)
    iy = np.clip(np.floor(fy).astype(int), 0, dem.shape[0] - 2)
    dx, dy = fx - ix, fy - iy
    a, b = dem[iy, ix], dem[iy, ix + 1]
    c, d = dem[iy + 1, ix], dem[iy + 1, ix + 1]
    return (a * (1 - dx) + b * dx) * (1 - dy) + (c * (1 - dx) + d * dx) * dy


def build_grid():
    dem, tx0, ty0 = mosaic()
    lat0 = (BBOX["lat_min"] + BBOX["lat_max"]) / 2
    km_lat = 110.574
    km_lon = 111.320 * math.cos(math.radians(lat0))
    w_km = (BBOX["lon_max"] - BBOX["lon_min"]) * km_lon
    h_km = (BBOX["lat_max"] - BBOX["lat_min"]) * km_lat
    cell_km = CELL_MM * SCALE / 1e6
    nx, ny = int(w_km / cell_km), int(h_km / cell_km)
    # מרכז כל תא. שורה 0 = דרום (y עולה צפונה)
    xs = (np.arange(nx) + 0.5) * cell_km
    ys = (np.arange(ny) + 0.5) * cell_km
    lon = BBOX["lon_min"] + xs / km_lon
    lat = BBOX["lat_min"] + ys / km_lat
    LON, LAT = np.meshgrid(lon, lat)
    h = sample(dem, tx0, ty0, LAT, LON)
    # ים: תאים בגובה 0 ומטה שמחוברים לשולי המפה (התיכון ומפרץ אילת).
    # ים המלח והכנרת לא נוגעים בשוליים ולכן נשארים בגובה האמיתי שלהם.
    low = h <= 1.0
    sea = np.zeros_like(low)
    sea[0, :] |= low[0, :]; sea[-1, :] |= low[-1, :]
    sea[:, 0] |= low[:, 0]; sea[:, -1] |= low[:, -1]
    while True:
        g = sea.copy()
        g[1:, :] |= sea[:-1, :]; g[:-1, :] |= sea[1:, :]
        g[:, 1:] |= sea[:, :-1]; g[:, :-1] |= sea[:, 1:]
        g &= low
        if (g == sea).all():
            break
        sea = g
    h = np.where(sea, 0.0, h)
    h = np.maximum(h, H_MIN)
    return h, sea, dict(nx=nx, ny=ny, w_km=w_km, h_km=h_km, cell_km=cell_km)


def z_of(h):
    return BASE_MM + (h - H_MIN) * K_MM_PER_M


# ---------- כתיבת STL ----------
def write_stl(path, tris, name):
    tris = np.asarray(tris, dtype=np.float32).reshape(-1, 3, 3)
    n = np.cross(tris[:, 1] - tris[:, 0], tris[:, 2] - tris[:, 0])
    ln = np.linalg.norm(n, axis=1, keepdims=True)
    n = np.divide(n, ln, out=np.zeros_like(n), where=ln > 0)
    rec = np.zeros(len(tris), dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
    rec["n"], rec["v"] = n, tris
    with open(path, "wb") as f:
        f.write(name.encode()[:80].ljust(80, b" "))
        f.write(struct.pack("<I", len(tris)))
        f.write(rec.tobytes())
    return len(tris)


def perimeter(nx, ny):
    """קודקודי ההיקף של רשת (nx+1)x(ny+1) נגד כיוון השעון במבט מלמעלה."""
    p = [(i, 0) for i in range(nx)] + [(nx, j) for j in range(ny)]
    p += [(i, ny) for i in range(nx, 0, -1)] + [(0, j) for j in range(ny, 0, -1)]
    return p


def bottom_fan(nx, ny, c):
    per = perimeter(nx, ny)
    cx, cy = nx * c / 2, ny * c / 2
    out = []
    for a, b in zip(per, per[1:] + per[:1]):
        # נורמל כלפי מטה: סדר הפוך
        out.append([(cx, cy, 0), (b[0] * c, b[1] * c, 0), (a[0] * c, a[1] * c, 0)])
    return out


def mesh_relief(h):
    """תבליט רציף: גובה בכל קודקוד, דפנות וקרקעית. אטום."""
    ny, nx = h.shape
    c = CELL_MM
    # גובה בקודקודים = ממוצע התאים הסמוכים
    p = np.pad(h, 1, mode="edge")
    hv = (p[:-1, :-1] + p[1:, :-1] + p[:-1, 1:] + p[1:, 1:]) / 4  # (ny+1, nx+1)
    Z = z_of(hv)
    X, Y = np.meshgrid(np.arange(nx + 1) * c, np.arange(ny + 1) * c)
    V = np.stack([X, Y, Z], -1)
    a, b = V[:-1, :-1], V[:-1, 1:]
    d, e = V[1:, :-1], V[1:, 1:]
    top = np.concatenate([np.stack([a, b, e], -2).reshape(-1, 3, 3),
                          np.stack([a, e, d], -2).reshape(-1, 3, 3)])
    walls = []
    per = perimeter(nx, ny)
    for p0, p1 in zip(per, per[1:] + per[:1]):
        A = (p0[0] * c, p0[1] * c); B = (p1[0] * c, p1[1] * c)
        za, zb = Z[p0[1], p0[0]], Z[p1[1], p1[0]]
        walls += [[(*A, 0), (*B, 0), (*B, zb)], [(*A, 0), (*B, zb), (*A, za)]]
    return np.concatenate([top, np.array(walls), np.array(bottom_fan(nx, ny, c))])


def fix_saddles(z):
    """פינת שחמט: שני תאים גבוהים באלכסון ושני נמוכים. הקצה האנכי בפינה משותף לארבעה קירות,
    וזו רשת לא־יריעתית. מעלים את הגבוה מבין הנמוכים לגובה הנמוך מבין הגבוהים, עד שאין כאלה."""
    ny, nx = z.shape
    fixed = 0
    while True:
        H = np.pad(z, 1, constant_values=0.0)
        a, b = H[:-1, :-1], H[:-1, 1:]
        c, d = H[1:, :-1], H[1:, 1:]
        s1 = np.minimum(a, d) > np.maximum(b, c)
        s2 = np.minimum(b, c) > np.maximum(a, d)
        js, is_ = np.nonzero(s1 | s2)
        if len(js) == 0:
            return z, fixed
        for j, i in zip(js, is_):
            H = np.pad(z, 1, constant_values=0.0)
            cells = [(j, i), (j, i + 1), (j + 1, i), (j + 1, i + 1)]
            v = [H[q] for q in cells]
            if min(v[0], v[3]) > max(v[1], v[2]):
                hi, low = min(v[0], v[3]), [cells[1], cells[2]]
            elif min(v[1], v[2]) > max(v[0], v[3]):
                hi, low = min(v[1], v[2]), [cells[0], cells[3]]
            else:
                continue
            # תא בתוך המפה (לא הריפוד), הגבוה מבין השניים
            cand = [q for q in low if 1 <= q[0] <= ny and 1 <= q[1] <= nx]
            q = max(cand, key=lambda q: H[q])
            z[q[0] - 1, q[1] - 1] = hi
            fixed += 1


def mesh_terraced(level_mm):
    """מדרגות: עמודה לכל תא בגובה המדרגה שלו, קירות אנכיים, קרקעית.
    קירות מפוצלים בכל גובה שנפגש בקודקוד, כדי שהרשת תהיה אטומה בלי T-junctions."""
    ny, nx = level_mm.shape
    c = CELL_MM
    H = np.pad(level_mm, 1, constant_values=0.0)  # מחוץ למפה גובה 0

    def heights_at(i, j):  # 4 התאים סביב הקודקוד (i, j)
        return {H[j, i], H[j, i + 1], H[j + 1, i], H[j + 1, i + 1]}

    tris = []
    # פאות עליונות
    Xs = np.arange(nx + 1) * c; Ys = np.arange(ny + 1) * c
    for j in range(ny):
        for i in range(nx):
            z = level_mm[j, i]
            a = (Xs[i], Ys[j], z); b = (Xs[i + 1], Ys[j], z)
            d = (Xs[i], Ys[j + 1], z); e = (Xs[i + 1], Ys[j + 1], z)
            tris += [[a, b, e], [a, e, d]]

    def wall(v1, v2, hi, lo, outward):
        """קיר בין קודקודים v1->v2, מ-lo עד hi. outward=True: נורמל לימין של v1->v2 (במבט מלמעלה)."""
        s1 = sorted(z for z in heights_at(*v1) if lo < z < hi)
        s2 = sorted(z for z in heights_at(*v2) if lo < z < hi)
        L = [lo] + s1 + [hi]; R = [lo] + s2 + [hi]
        P1 = lambda z: (v1[0] * c, v1[1] * c, z)
        P2 = lambda z: (v2[0] * c, v2[1] * c, z)
        i = k = 0
        out = []
        while i < len(L) - 1 or k < len(R) - 1:
            if k < len(R) - 1 and (i == len(L) - 1 or R[k + 1] <= L[i + 1]):
                t = [P1(L[i]), P2(R[k]), P2(R[k + 1])]; k += 1
            else:
                t = [P1(L[i]), P2(R[k]), P1(L[i + 1])]; i += 1
            out.append(t if outward else [t[0], t[2], t[1]])
        return out

    # קירות אופקיים בין שורות: הקצה מ-(i,j) ל-(i+1,j), התא מתחת j-1 ומעל j
    for j in range(ny + 1):
        for i in range(nx):
            below, above = H[j, i + 1], H[j + 1, i + 1]
            if below == above:
                continue
            hi, lo = max(below, above), min(below, above)
            # הקיר פונה לצד הנמוך. אם הנמוך למטה (דרום), נורמל -y
            # v1->v2 בכיוון +x: שמאל = +y. נורמל -y => הפוך
            tris += wall((i, j), (i + 1, j), hi, lo, outward=(above > below))
    for i in range(nx + 1):
        for j in range(ny):
            left, right = H[j + 1, i], H[j + 1, i + 1]
            if left == right:
                continue
            hi, lo = max(left, right), min(left, right)
            # v1->v2 בכיוון +y: שמאל = -x. הנמוך משמאל => נורמל -x
            tris += wall((i, j), (i, j + 1), hi, lo, outward=(left > right))
    tris += bottom_fan(nx, ny, c)
    return np.array(tris)


def main():
    h, sea, g = build_grid()
    ny, nx = h.shape
    print(f"grid {nx}x{ny}, h {h.min():.0f}..{h.max():.0f} m")
    OUT.mkdir(exist_ok=True)
    meta = dict(
        name="ארץ ישראל: מפה טופוגרפית",
        source="AWS Terrain Tiles (Terrarium, SRTM/ETOPO1), zoom %d" % ZOOM,
        bbox=BBOX, scale=f"1:{SCALE:,}", cell_mm=CELL_MM, cell_km=g["cell_km"],
        mm_per_100m=K_MM_PER_M * 100, vertical_exaggeration=K_MM_PER_M * SCALE / 1000,
        base_mm=BASE_MM, h_min_m=H_MIN, h_max_m=float(h.max()),
        size_mm=[round(nx * CELL_MM, 1), round(ny * CELL_MM, 1), round(float(z_of(h.max())), 1)],
        sea_level_z_mm=round(float(z_of(0)), 2),
    )
    t = mesh_relief(h)
    meta["relief_triangles"] = write_stl(OUT / "israel-relief.stl", t, "Israel relief 1:2,000,000 VE20")

    # שכבות: כל תא יבשה עולה לראש רצועת ה-100 מ' שלו, כך שהחוף בולט מדרגה אחת מעל הים.
    # הים יושב בדיוק על מפלס 0.
    lv = np.ceil(np.maximum(h, H_MIN + 1) / CONTOUR_M) * CONTOUR_M
    lv = np.where(sea, 0.0, lv)
    z = np.round(z_of(lv) / LAYER_MM) * LAYER_MM  # כל מדרגה בכפולה של שכבת הדפסה
    z, fixed = fix_saddles(z)
    meta["saddle_cells_raised"] = fixed
    t = mesh_terraced(z)
    meta["terraced_triangles"] = write_stl(OUT / "israel-terraced.stl", t, "Israel terraced 100m 1:2,000,000")
    levels = sorted(set(np.round(z.flatten(), 2).tolist()))
    meta["terrace_count"] = len(levels)
    # הצעה להחלפת צבע (Pause / Filament change) לפי רצועות גובה
    bands = [(0, "כחול: הים ושקע הבקע (מההתחלה)"), (0, "ירוק: מישור החוף"), (300, "צהוב"), (700, "חום"), (1000, "לבן: פסגות")]
    meta["color_changes"] = [dict(at_m=m, z_mm=round(float(z_of(m)) + (LAYER_MM if i == 1 else 0), 2), color=cname)
                             for i, (m, cname) in enumerate(bands) if i > 0]
    (OUT / "israel.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2))
    print(json.dumps(meta, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
