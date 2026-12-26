#!/usr/bin/env python3
"""מחולל מודל טופוגרפי של ארץ ישראל להדפסה תלת־ממדית.

מקור גובה: אריחי Terrarium הפתוחים (AWS Terrain Tiles, מבוססי SRTM ו-ETOPO1).
פלט: STL בינארי בשתי גרסאות, תבליט רציף ומדרגות שכבה, וקובץ JSON עם הפרמטרים.

הנוסחה (פירוט ב-topo/SCALE.md):
  קנה מידה אופקי  S = 1:1,350,000 באלכסון על פלטה של 250 מ"מ (ברירת מחדל ישרה: 1:2,000,000)
  רשת הדגימה      0.5 מ"מ, כמעט רוחב נחיר
  גובה            k = 0.01 מ"מ למטר    -> 1 מ"מ = 100 מ' = 5 שכבות של 0.2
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
ROTATE_DEG = 0.0           # סיבוב על הפלטה
OUT_NAME = None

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
    return h, sea, dict(nx=nx, ny=ny, w_km=w_km, h_km=h_km, cell_km=cell_km, LON=LON, LAT=LAT)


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


# ---------- גבולות ----------
BORDERS = Path(__file__).resolve().parent / "borders.geojson"
REGIONS = {
    "borders": ("ISR", "PSX"),   # ארץ ישראל: מהים עד הירדן, כולל יהודה, שומרון, עזה, רמת הגולן והחרמון
}


def load_rings(region):
    d = json.loads(BORDERS.read_text())
    rings = []
    for f in d["features"]:
        if f["properties"]["id"] not in REGIONS[region]:
            continue
        g = f["geometry"]
        polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
        rings += [np.array(pl[0]) for pl in polys]
    return rings


def inside(LON, LAT, rings):
    """זוגי־אי זוגי (ray casting), מוקטר על כל הרשת."""
    m = np.zeros(LON.shape, bool)
    for r in rings:
        x1, y1 = r[:, 0], r[:, 1]
        x2, y2 = np.roll(x1, 1), np.roll(y1, 1)
        for a, b, c, d in zip(x1, y1, x2, y2):
            if b == d:
                continue
            cross = ((b > LAT) != (d > LAT)) & (LON < (c - a) * (LAT - b) / (d - b) + a)
            m ^= cross
    return m


def fix_mask_saddles(mask):
    """שני תאים מלאים באלכסון ושניים ריקים: נוגעים רק בנקודה. ממלאים תא אחד כדי שהגוף יהיה רציף ואטום."""
    ny, nx = mask.shape
    added = 0
    while True:
        M = np.pad(mask, 1)
        a, b, c, d = M[:-1, :-1], M[:-1, 1:], M[1:, :-1], M[1:, 1:]
        sad = (a & d & ~b & ~c) | (b & c & ~a & ~d)
        js, is_ = np.nonzero(sad)
        if not len(js):
            return mask, added
        for j, i in zip(js, is_):
            for q in ((j, i + 1), (j + 1, i), (j, i), (j + 1, i + 1)):
                if 1 <= q[0] <= ny and 1 <= q[1] <= nx and not mask[q[0] - 1, q[1] - 1]:
                    mask[q[0] - 1, q[1] - 1] = True
                    added += 1
                    break
        # חוזרים לבדוק: מילוי יכול ליצור פינה חדשה


def mesh_relief_masked(h, mask):
    """תבליט רציף בתוך מתאר: פני שטח משותפים לקודקודים, קירות אנכיים לאורך הגבול, קרקעית לכל תא."""
    ny, nx = h.shape
    c = CELL_MM
    M = np.pad(mask, 1).astype(float)
    P = np.pad(np.where(mask, h, 0.0), 1)
    cnt = M[:-1, :-1] + M[1:, :-1] + M[:-1, 1:] + M[1:, 1:]
    sm = P[:-1, :-1] + P[1:, :-1] + P[:-1, 1:] + P[1:, 1:]
    hv = np.divide(sm, cnt, out=np.zeros_like(sm), where=cnt > 0)
    Z = z_of(hv)
    X, Y = np.meshgrid(np.arange(nx + 1) * c, np.arange(ny + 1) * c)
    V = np.stack([X, Y, Z], -1)
    V0 = np.stack([X, Y, np.zeros_like(Z)], -1)
    a, b, d, e = V[:-1, :-1], V[:-1, 1:], V[1:, :-1], V[1:, 1:]
    a0, b0, d0, e0 = V0[:-1, :-1], V0[:-1, 1:], V0[1:, :-1], V0[1:, 1:]
    m = mask
    parts = [np.stack([a, b, e], -2)[m], np.stack([a, e, d], -2)[m],
             np.stack([a0, e0, b0], -2)[m], np.stack([a0, d0, e0], -2)[m]]
    walls = []
    Mb = np.pad(mask, 1)
    def quad(p, q, outward):
        (i1, j1), (i2, j2) = p, q
        P1b, P2b = V0[j1, i1], V0[j2, i2]
        P1t, P2t = V[j1, i1], V[j2, i2]
        t = [[P1b, P2b, P2t], [P1b, P2t, P1t]]
        return t if outward else [[x[0], x[2], x[1]] for x in t]
    # קצוות אופקיים: בין תא (j-1,i) לתא (j,i). ברירת המחדל פונה ל-y-
    for j in range(ny + 1):
        for i in range(nx):
            below, above = Mb[j, i + 1], Mb[j + 1, i + 1]
            if below != above:
                walls += quad((i, j), (i + 1, j), outward=above)
    # קצוות אנכיים: בין תא (j,i-1) לתא (j,i). ברירת המחדל פונה ל-x+
    for i in range(nx + 1):
        for j in range(ny):
            left, right = Mb[j + 1, i], Mb[j + 1, i + 1]
            if left != right:
                walls += quad((i, j), (i, j + 1), outward=left)
    parts.append(np.array(walls))
    return np.concatenate([p.reshape(-1, 3, 3) for p in parts])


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
            if z <= 0:
                continue  # תא ריק: מחוץ לגבול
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
    if (level_mm > 0).all():
        tris += bottom_fan(nx, ny, c)
    else:  # מתאר לא מלבני: קרקעית לכל תא מלא
        for j, i in zip(*np.nonzero(level_mm > 0)):
            a = (Xs[i], Ys[j], 0); b = (Xs[i + 1], Ys[j], 0)
            d = (Xs[i], Ys[j + 1], 0); e = (Xs[i + 1], Ys[j + 1], 0)
            tris += [[a, e, b], [a, d, e]]
    return np.array(tris)


def main(region="rect"):
    global BBOX
    mask = None
    if region != "rect":
        rings = load_rings(region)
        pts = np.vstack(rings)
        BBOX = dict(lat_min=round(pts[:, 1].min() - 0.01, 3), lat_max=round(pts[:, 1].max() + 0.01, 3),
                    lon_min=round(pts[:, 0].min() - 0.01, 3), lon_max=round(pts[:, 0].max() + 0.01, 3))
    h, sea, g = build_grid()
    ny, nx = h.shape
    if region != "rect":
        mask = inside(g["LON"], g["LAT"], rings) & ~sea
        mask, added = fix_mask_saddles(mask)
        return main_masked(region, h, mask, added, g)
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


def rotate(tris):
    """סיבוב סביב ציר Z, להצבה באלכסון על הפלטה. אותה פעולה לכל קודקוד, ולכן הרשת נשארת אטומה."""
    if not ROTATE_DEG:
        return tris
    t = math.radians(ROTATE_DEG)
    x, y = tris[..., 0].copy(), tris[..., 1].copy()
    tris[..., 0] = x * math.cos(t) - y * math.sin(t)
    tris[..., 1] = x * math.sin(t) + y * math.cos(t)
    return tris


def main_masked(region, h, mask, added, g):
    ny, nx = h.shape
    name = "ארץ ישראל לפי גבולות: מהים עד הירדן, יהודה, שומרון, עזה, רמת הגולן והחרמון"
    h = np.where(mask, np.maximum(h, H_MIN), 0.0)
    hm = h[mask]
    meta = dict(name=name, region=region, borders="Natural Earth 10m admin 0 (%s)" % ", ".join(REGIONS[region]),
                source="AWS Terrain Tiles (Terrarium, SRTM/ETOPO1), zoom %d" % ZOOM, bbox=BBOX,
                scale=f"1:{SCALE:,}", cell_mm=CELL_MM, mm_per_100m=round(K_MM_PER_M * 100, 4), contour_m=CONTOUR_M,
                vertical_exaggeration=K_MM_PER_M * SCALE / 1000, base_mm=BASE_MM,
                h_min_m=float(hm.min()), h_max_m=float(hm.max()), area_km2=int(mask.sum() * g["cell_km"] ** 2),
                mask_cells_added=added)
    ys, xs = np.nonzero(mask)
    meta["size_mm"] = [round((xs.max() - xs.min() + 1) * CELL_MM, 1), round((ys.max() - ys.min() + 1) * CELL_MM, 1),
                       round(float(z_of(hm.max())), 1)]
    out = OUT_NAME or region
    t = rotate(mesh_relief_masked(h, mask))
    meta["rotate_deg"] = ROTATE_DEG
    meta["relief_triangles"] = write_stl(OUT / f"{out}-relief.stl", t, f"{out} relief 1:{SCALE}")
    lv = np.ceil(np.maximum(h, H_MIN + 1) / CONTOUR_M) * CONTOUR_M
    z = np.where(mask, np.round(z_of(lv) / LAYER_MM) * LAYER_MM, 0.0)
    z, fixed = fix_saddles(z)
    meta["saddle_cells_raised"] = fixed
    t = rotate(mesh_terraced(z))
    meta["terraced_triangles"] = write_stl(OUT / f"{out}-terraced.stl", t, f"{out} terraced {CONTOUR_M}m")
    meta["terrace_count"] = len(set(np.round(z[z > 0], 2).tolist()))
    meta["footprint_mm"] = [round(float(np.ptp(t[..., 0])), 1), round(float(np.ptp(t[..., 1])), 1)]
    (OUT / f"{out}.json").write_text(json.dumps(meta, ensure_ascii=False, indent=2))
    print(json.dumps(meta, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    import argparse
    ap = argparse.ArgumentParser(description="מפה טופוגרפית של ארץ ישראל להדפסה")
    ap.add_argument("region", nargs="?", default="borders", choices=["rect", "borders"])
    ap.add_argument("--scale", type=int, default=SCALE, help="המכנה של קנה המידה, למשל 1350000")
    ap.add_argument("--rotate", type=float, default=0.0, help="סיבוב על הפלטה במעלות, למשל -34.5")
    ap.add_argument("--name", default=None, help="שם קובצי הפלט")
    ap.add_argument("--cell", type=float, default=CELL_MM, help="רשת הדגימה במ\"מ")
    ap.add_argument("--k", type=float, default=K_MM_PER_M, help="מ\"מ גובה לכל מטר, למשל 0.001")
    ap.add_argument("--base", type=float, default=BASE_MM, help="עובי הבסיס במ\"מ")
    ap.add_argument("--contour", type=int, default=CONTOUR_M, help="מרווח המדרגות במטרים")
    a = ap.parse_args()
    SCALE, ROTATE_DEG, OUT_NAME = a.scale, a.rotate, a.name
    CELL_MM, K_MM_PER_M, BASE_MM, CONTOUR_M = a.cell, a.k, a.base, a.contour
    main(a.region)
