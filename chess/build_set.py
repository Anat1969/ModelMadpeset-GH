"""סט שחמט להדפסה: כלי בודד בכל קובץ, ולוחות הדפסה משולבים לכל מדפסת.

כל כלי הוא כמה גופים סגורים שחופפים זה לזה. תוכנת החיתוך מאחדת אותם.
הרצה: python3 chess/build_set.py <תיקיית פלט>
מידות במ"מ. הגדלים נגזרים מהחייל הקיים (בסיס 12 מ"מ, גובה 48 מ"מ).
"""
import math, struct, sys, os, json
import numpy as np

SEG = 40  # מקטעים בסיבוב


# ---------- גאומטריה ----------
def fix(tris):
    t = np.asarray(tris, dtype=np.float64).reshape(-1, 3, 3)
    v = np.einsum("ij,ij->i", t[:, 0], np.cross(t[:, 1], t[:, 2])).sum() / 6
    return t[:, ::-1] if v < 0 else t


def smooth_profile(keys, steps=8):
    """keys: (r, z, חלק) , חלק=True: מעבר מעוגל למפתח הבא."""
    out = [keys[0][:2]]
    for (r0, z0, sm), (r1, z1, _) in zip(keys, keys[1:]):
        if sm:
            for i in range(1, steps + 1):
                t = i / steps
                s = t * t * (3 - 2 * t)
                out.append((r0 + (r1 - r0) * s, z0 + (z1 - z0) * t))
        else:
            out.append((r1, z1))
    return out


def lathe(profile):
    """פרופיל (r,z) מלמטה למעלה, מתחיל ונגמר על הציר (r=0)."""
    clean = []
    for pt in profile:
        if not clean or abs(pt[0] - clean[-1][0]) > 1e-9 or abs(pt[1] - clean[-1][1]) > 1e-9:
            clean.append(pt)
    profile = clean
    rings = []
    for r, z in profile:
        rings.append([(r * math.cos(2 * math.pi * j / SEG), r * math.sin(2 * math.pi * j / SEG), z) for j in range(SEG)])
    tris = []
    for i in range(len(profile) - 1):
        r0, r1 = profile[i][0], profile[i + 1][0]
        for j in range(SEG):
            k = (j + 1) % SEG
            a, b, c, d = rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]
            if r0 < 1e-9 and r1 < 1e-9:
                continue
            if r0 < 1e-9:
                tris.append((a, c, d))
            elif r1 < 1e-9:
                tris.append((a, b, c))
            else:
                tris += [(a, b, c), (a, c, d)]
    return fix(tris)


def hull(pts):
    pts = sorted(set(map(tuple, pts)))
    def half(P):
        h = []
        for p in P:
            while len(h) >= 2 and (h[-1][0] - h[-2][0]) * (p[1] - h[-2][1]) - (h[-1][1] - h[-2][1]) * (p[0] - h[-2][0]) <= 0:
                h.pop()
            h.append(p)
        return h[:-1]
    return half(pts) + half(pts[::-1])


def prism(poly, y0, y1):
    """פוליגון קמור במישור (x,z), מוצמד לעובי בכיוון y."""
    tris = []
    n = len(poly)
    for i in range(1, n - 1):
        tris.append(((poly[0][0], y0, poly[0][1]), (poly[i + 1][0], y0, poly[i + 1][1]), (poly[i][0], y0, poly[i][1])))
        tris.append(((poly[0][0], y1, poly[0][1]), (poly[i][0], y1, poly[i][1]), (poly[i + 1][0], y1, poly[i + 1][1])))
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        tris += [((a[0], y0, a[1]), (b[0], y0, b[1]), (b[0], y1, b[1])), ((a[0], y0, a[1]), (b[0], y1, b[1]), (a[0], y1, a[1]))]
    return fix(tris)


def box(cx, cy, z0, sx, sy, h, ang=0.0):
    p = [(-sx / 2, -sy / 2), (sx / 2, -sy / 2), (sx / 2, sy / 2), (-sx / 2, sy / 2)]
    c, s = math.cos(ang), math.sin(ang)
    q = [(cx + x * c - y * s, cy + x * s + y * c) for x, y in p]
    tris = []
    for z, up in ((z0, False), (z0 + h, True)):
        a, b, c_, d = [(x, y, z) for x, y in q]
        tris += [(a, c_, b), (a, d, c_)] if not up else [(a, b, c_), (a, c_, d)]
    for i in range(4):
        (x0, y0), (x1, y1) = q[i], q[(i + 1) % 4]
        tris += [((x0, y0, z0), (x1, y1, z0), (x1, y1, z0 + h)), ((x0, y0, z0), (x1, y1, z0 + h), (x0, y0, z0 + h))]
    return fix(tris)


def ball(cz, r):
    pts = [(0, cz - r)] + [(r * math.sin(a), cz - r * math.cos(a)) for a in np.linspace(0.25, math.pi - 0.25, 9)] + [(0, cz + r)]
    return lathe(pts)


def foot(b):
    """בסיס משותף: דיסק עם שיפוע, עד גובה 5."""
    return [(0, 0, False), (b, 0, False), (b, 2.5, False), (b - 1.2, 5, False)]


# ---------- הכלים ----------
def pawn():
    b = 6.0
    keys = foot(b) + [(b - 1.2, 5, True), (2.4, 17, True), (2.9, 24, False), (4.6, 26, False), (4.6, 27.5, True), (2.6, 30, False)]
    prof = smooth_profile(keys, 6)
    head_c = 44.6
    head = [(3.4 * math.sin(a), head_c - 3.4 * math.cos(a) * 1.0) for a in np.linspace(0.0, math.pi, 12)]
    prof = prof + [(2.6, 30)] + [(r, z) for r, z in head[1:-1]]
    top = (0, head_c + 3.4)
    body = lathe([(0, 0)] + [(r, z) for r, z in prof[1:]] + [top])
    return [body]


def lathe_piece(b, stem_top, stem_r_top, collar_z, collar_r, head, top_z):
    keys = foot(b) + [(b - 1.2, 5, True), (b * 0.52, 16, True), (stem_r_top, stem_top, False)]
    prof = smooth_profile(keys, 8)
    prof += [(collar_r, collar_z), (collar_r, collar_z + 2.4), (stem_r_top + 0.4, collar_z + 4.4)]
    prof += head
    return prof


def king():
    b = 9.0
    prof = lathe_piece(b, 62, 3.6, 66, 7.4, [], 0)
    prof += smooth_profile([(4.0, 70.8, True), (7.4, 82, True), (6.8, 91, True), (4.6, 98, False), (4.6, 99, False)], 8)
    prof += [(0, 99)]
    body = lathe([(0, 0)] + prof[1:])
    cross = [box(0, 0, 98, 3.0, 3.0, 10.0), box(0, 0, 103, 9.0, 3.0, 3.0)]
    return [body] + cross


def queen():
    b = 8.5
    prof = lathe_piece(b, 56, 3.4, 60, 7.0, [], 0)
    prof += smooth_profile([(3.8, 64.8, True), (7.2, 76, True), (5.6, 84, True), (3.4, 88, False), (3.4, 88.6, False)], 8)
    prof += [(0, 88.6)]
    body = lathe([(0, 0)] + prof[1:])
    return [body, ball(92.6, 3.4)]


def bishop():
    b = 7.5
    prof = lathe_piece(b, 40, 3.0, 44, 5.8, [], 0)
    head = [(0, 0)]
    prof_h = [(3.0, 48.4)]
    for a in np.linspace(0.0, math.pi, 14)[1:-1]:
        prof_h.append((5.0 * math.sin(a), 48.4 + 11.0 - 11.0 * math.cos(a)))
    prof += prof_h + [(1.8, 70.6), (1.8, 71.4), (0, 71.4)]
    body = lathe([(0, 0)] + prof[1:])
    # חריץ אלכסוני נוסף כמראה: פס דק על הראש
    return [body, ball(74.0, 3.0)]


def rook():
    b = 8.0
    keys = foot(b) + [(b - 1.2, 5, True), (5.8, 15, False), (5.8, 36, True), (6.2, 40, False), (7.4, 42, False), (7.4, 46.5, False), (6.4, 47.5, False), (0, 47.5, False)]
    body = lathe(smooth_profile(keys, 6))
    merl = [box(5.2 * math.cos(a), 5.2 * math.sin(a), 47, 3.0, 3.8, 10.0, a) for a in [2 * math.pi * i / 6 for i in range(6)]]
    return [body] + merl


def knight():
    b = 7.5
    keys = foot(b) + [(b - 1.2, 5, True), (5.4, 14, False), (6.6, 15, False), (6.6, 17, False), (0, 17, False)]
    base = lathe(smooth_profile(keys, 6))
    ox = -2.0
    def P(pts):
        return [(x + ox, z) for x, z in pts]
    neck = P([(-6, 16), (6, 16), (6, 30), (5, 40), (1, 48), (-5, 50), (-8, 34)])
    head = P([(-4, 44), (-2, 60), (4, 63), (12, 52), (14, 47), (8, 41), (1, 41)])
    ear = P([(-2.5, 58), (-0.5, 67), (3.5, 63), (2.5, 58)])
    parts = [base]
    for poly, w in ((neck, 3.8), (head, 3.2), (ear, 1.4)):
        parts.append(prism(hull(poly), -w, w))
    return parts


PIECES = {"חייל": pawn, "צריח": rook, "פרש": knight, "רץ": bishop, "מלכה": queen, "מלך": king}
SET = [("חייל", 8), ("צריח", 2), ("פרש", 2), ("רץ", 2), ("מלכה", 1), ("מלך", 1)]


# ---------- בדיקות ושמירה ----------
def edges_ok(t):
    key = lambda p: tuple(np.round(p, 4))
    from collections import Counter
    c = Counter()
    for tri in t:
        v = [key(p) for p in tri]
        for i in range(3):
            c[(v[i], v[(i + 1) % 3])] += 1
    bad = [e for e, n in c.items() if n != 1 or c.get((e[1], e[0]), 0) != 1]
    return len(bad)


def volume(t):
    return np.einsum("ij,ij->i", t[:, 0], np.cross(t[:, 1], t[:, 2])).sum() / 6


def bbox(parts):
    a = np.concatenate([p.reshape(-1, 3) for p in parts])
    return a.min(0), a.max(0)


def write_stl(path, parts, name="madpeset"):
    t = np.concatenate(parts)
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    rec = np.zeros(len(t), dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
    rec["n"], rec["v"] = n, t
    with open(path, "wb") as f:
        f.write(name.encode()[:80].ljust(80, b" "))
        f.write(struct.pack("<I", len(t)))
        f.write(rec.tobytes())


# ---------- סידור על המשטח ----------
GAP, MARGIN = 5.0, 6.0


def pack(items, W, D):
    """items: [(שם, (w,d))]. סידור במדפים. מחזיר מרכזים, או None אם לא נכנס."""
    items = sorted(items, key=lambda x: -x[1][1])
    x = y = MARGIN
    shelf = 0.0
    out = []
    for name, (w, d) in items:
        if x + w > W - MARGIN + 1e-9:
            x, y, shelf = MARGIN, y + shelf + GAP, 0.0
        if y + d > D - MARGIN + 1e-9:
            return None
        out.append((name, x + w / 2, y + d / 2))
        x += w + GAP
        shelf = max(shelf, d)
    return out


PRINTERS = [
    ("mini", "Prusa Mini / A1 mini", 180, 180, 180),
    ("ender3", "Creality Ender 3", 220, 220, 250),
    ("mk4", "Prusa MK4", 250, 210, 220),
    ("p250", "פלטה 250 × 250", 250, 250, 250),
    ("bambu", "Bambu Lab X1 / P1 / A1", 256, 256, 256),
    ("k1max", "Creality K1 Max", 300, 300, 300),
]


def main(out):
    os.makedirs(out, exist_ok=True)
    built, info = {}, {}
    for name, fn in PIECES.items():
        parts = fn()
        lo, hi = bbox(parts)
        shift = np.array([-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]])
        parts = [p + shift for p in parts]
        lo, hi = bbox(parts)
        bad = sum(edges_ok(p) for p in parts)
        vol = sum(volume(p) for p in parts)
        built[name] = parts
        info[name] = {"size": [round(float(x), 1) for x in (hi - lo)], "open_edges": bad, "vol_cm3": round(float(vol) / 1000, 2)}
        write_stl(os.path.join(out, f"piece_{name}.stl"), parts, name)
        print(f"{name}: {info[name]}")

    # לוח אחד מתאים לכל המדפסות: מסדרים לפי הקטנה שבהן, ובודקים שכולן מכילות אותו
    W, D = min(p[2] for p in PRINTERS), min(p[3] for p in PRINTERS)
    tallest = max(v["size"][2] for v in info.values())
    plates = []
    for sets, label in ((1, "set1"), (2, "set2")):
        items = [(name, tuple(info[name]["size"][:2])) for _ in range(sets) for name, n in SET for _ in range(n)]
        lay = pack(items, W, D)
        assert lay, "לא נכנס"
        parts = []
        for name, cx, cy in lay:
            parts += [p + np.array([cx - W / 2, cy - D / 2, 0.0]) for p in built[name]]
        fname = f"plate_{label}.stl"
        write_stl(os.path.join(out, fname), parts, f"plate {label}")
        lo, hi = bbox(parts)
        fits = [p[1] for p in PRINTERS if hi[0] - lo[0] <= p[2] and hi[1] - lo[1] <= p[3] and tallest <= p[4]]
        plates.append({"file": fname, "sets": sets, "pieces": len(lay), "plate_mm": [round(float(x), 1) for x in (hi - lo)],
                       "tallest_mm": tallest, "fits": fits})
        print(f"{fname}: {len(lay)} כלים, {[round(float(x), 1) for x in (hi - lo)]}, מתאים ל-{len(fits)} מדפסות")
    json.dump({"pieces": info, "plates": plates}, open(os.path.join(out, "plan.json"), "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "chess/out")
