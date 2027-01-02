"""לוחות הדפסה מחלקי STL קיימים: סט אחד לכל צבע, בסיס וגוף של כל כלי צמודים.

הרצה: python3 chess/pack_parts.py <תיקיית חלקים> <תיקיית פלט>
שמות הקבצים: "<כלי> - <בסיס|גוף>.stl". החלקים לא משתנים, רק מסודרים.
כלל: על כל לוח סט אחד לכל היותר (מלך אחד, מלכה אחת). לבן ושחור מודפסים בנפרד, כי הם בצבע אחר.
אם סט לא נכנס בפלטה, הוא מתפצל לכמה לוחות, ולכל לוח כתוב כמה כלים יש בו.
"""
import sys, os, json, glob, struct, hashlib
import numpy as np

# שוליים בטוחים: קו ניקוי של המדפסת, שולי הדבקה (brim) ומרווח מהקצה. מרווח בין חלקים: שני שולי הדבקה.
MARGIN, GAP, PAIR = 15.0, 8.0, 6.0

# סט אחד של צבע אחד: כמה מכל כלי
SET = [("מלך", 1), ("מלכה", 1), ("צריח", 2), ("סוס", 2), ("רץ", 2), ("חייל", 8)]
COLORS = ["לבן", "שחור"]

PRINTERS = [
    ("mini", "Prusa Mini / A1 mini", 180, 180, 180),
    ("ender3", "Creality Ender 3", 220, 220, 250),
    ("mk4", "Prusa MK4", 250, 210, 220),
    ("p250", "פלטה 250 × 250 / Bambu", 250, 250, 250),
    ("k1max", "Creality K1 Max", 300, 300, 300),
]


def load(p):
    b = open(p, "rb").read()
    n = struct.unpack("<I", b[80:84])[0]
    assert 84 + 50 * n == len(b), f"{p}: לא STL בינארי"
    r = np.frombuffer(b[84:], dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")], count=n)
    return r["v"].astype(np.float64)


def write_stl(path, tris, name):
    t = np.concatenate(tris)
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    rec = np.zeros(len(t), dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")])
    rec["n"], rec["v"] = n, t
    with open(path, "wb") as f:
        f.write(name.encode("ascii", "ignore")[:80].ljust(80, b" "))
        f.write(struct.pack("<I", len(t)))
        f.write(rec.tobytes())


def shelves(units, W, D):
    """מסדר יחידות בשורות בתוך שטח בטוח. מחזיר (מיקומים, כמה נכנסו)."""
    x, y, row, out = MARGIN, MARGIN, 0.0, []
    for u in units:
        if x + u["w"] > W - MARGIN + 1e-9:
            x, y, row = MARGIN, y + row + GAP, 0.0
        if y + u["d"] > D - MARGIN + 1e-9:
            break
        out.append((u, x, y))
        x += u["w"] + GAP
        row = max(row, u["d"])
    return out, len(out)


def build_units(parts):
    units = []
    for kind, n in SET:
        b, g = parts[f"{kind} - בסיס"], parts[f"{kind} - גוף"]
        for i in range(n):
            units.append({"kind": kind, "b": b, "g": g, "w": b["w"] + PAIR + g["w"], "d": max(b["d"], g["d"])})
    return units


def split_plates(units, W, D):
    """מחלק לכמה לוחות, בלי לפרק קבוצת כלים מאותו סוג בלי צורך. מחזיר רשימת לוחות."""
    plates, rest = [], list(units)
    while rest:
        lay, n = shelves(rest, W, D)
        if n == 0:
            return None
        plates.append(lay)
        rest = rest[n:]
    return plates


def main(src, out):
    os.makedirs(out, exist_ok=True)
    parts = {}
    for f in sorted(glob.glob(os.path.join(src, "*.stl"))):
        name = os.path.basename(f)[:-4]
        t = load(f)
        a = t.reshape(-1, 3)
        lo, hi = a.min(0), a.max(0)
        t = t - np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]])
        parts[name] = {"t": t, "w": float(hi[0] - lo[0]), "d": float(hi[1] - lo[1]), "h": float(hi[2] - lo[2])}
    for kind, _ in SET:
        for side in ("בסיס", "גוף"):
            assert f"{kind} - {side}" in parts, f"חסר: {kind} - {side}"
    tallest = max(p["h"] for p in parts.values())
    units = build_units(parts)
    plan, seen = [], {}
    for pid, pname, W, D, H in PRINTERS:
        if tallest > H:
            continue
        plates = split_plates(units, W, D)
        if plates is None:
            print(f"{pname}: חלק גדול מהפלטה")
            continue
        for i, lay in enumerate(plates, 1):
            tris, kinds = [], {}
            for u, x, y in lay:
                cx = x - W / 2
                cy = y + u["d"] / 2 - D / 2
                tris.append(u["b"]["t"] + np.array([cx + u["b"]["w"] / 2, cy, 0.0]))
                tris.append(u["g"]["t"] + np.array([cx + u["b"]["w"] + PAIR + u["g"]["w"] / 2, cy, 0.0]))
                kinds[u["kind"]] = kinds.get(u["kind"], 0) + 1
            a = np.concatenate([t.reshape(-1, 3) for t in tris])
            lo, hi = a.min(0), a.max(0)
            # בדיקה: כל חלק בתוך השטח הבטוח של הפלטה
            assert lo[0] >= -W / 2 + MARGIN - 1e-6 and hi[0] <= W / 2 - MARGIN + 1e-6, "חורג מהפלטה (רוחב)"
            assert lo[1] >= -D / 2 + MARGIN - 1e-6 and hi[1] <= D / 2 - MARGIN + 1e-6, "חורג מהפלטה (עומק)"
            key = hashlib.md5(a.tobytes()).hexdigest() + str(len(plates)) + str(i)
            rec = {"printer": pid, "name": pname, "bed": [W, D, H], "plate_no": i, "plates": len(plates), "pieces": len(lay),
                   "kinds": kinds, "extent": [round(float(x), 1) for x in (hi - lo)], "edge_mm": round(float(min(W / 2 + lo[0], W / 2 - hi[0], D / 2 + lo[1], D / 2 - hi[1])), 1)}
            if key in seen:
                seen[key]["same_as"].append(pname)
                continue
            fn = f"plate_{pid}_{i}.stl"
            write_stl(os.path.join(out, fn), tris, f"plate {pid} {i}")
            rec.update({"file": fn, "same_as": [pname]})
            seen[key] = rec
            plan.append(rec)
            print(f"{pname}: לוח {i} מתוך {len(plates)}: {len(lay)} כלים, {rec['extent']}, מהקצה {rec['edge_mm']} מ\"מ, {kinds}")
    json.dump({"colors": COLORS, "plates": plan}, open(os.path.join(out, "plan.json"), "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
