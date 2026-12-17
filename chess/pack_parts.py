"""לוחות הדפסה מחלקי STL קיימים (בסיס וגוף לכל כלי), לפי הפלטה של כל מדפסת.

הרצה: python3 chess/pack_parts.py <תיקיית חלקים> <תיקיית פלט>
שמות הקבצים: "<כלי> - <בסיס|גוף>.stl". המחולל לא משנה את החלקים, רק מסדר אותם.
"""
import sys, os, json, glob
import numpy as np
sys.path.insert(0, os.path.dirname(__file__))
from build_set import pack, write_stl, PRINTERS, GAP, MARGIN
import struct

COUNTS = {"חייל": 8, "צריח": 2, "סוס": 2, "רץ": 2, "מלכה": 1, "מלך": 1}


def load(p):
    b = open(p, "rb").read()
    n = struct.unpack("<I", b[80:84])[0]
    assert 84 + 50 * n == len(b), f"{p}: לא STL בינארי"
    r = np.frombuffer(b[84:], dtype=[("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")], count=n)
    return r["v"].astype(np.float64)


def main(src, out):
    os.makedirs(out, exist_ok=True)
    parts = {}
    for f in sorted(glob.glob(os.path.join(src, "*.stl"))):
        name = os.path.basename(f)[:-4]
        t = load(f)
        a = t.reshape(-1, 3)
        lo, hi = a.min(0), a.max(0)
        t = t - np.array([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2]])
        parts[name] = (t, (float(hi[0] - lo[0]), float(hi[1] - lo[1]), float(hi[2] - lo[2])))
    tallest = max(s[2] for _, s in parts.values())
    plan = []
    for pid, pname, W, D, H in PRINTERS:
        if tallest > H:
            continue
        best = None
        for sets in range(1, 9):
            items = [(n, parts[n][1][:2]) for _ in range(sets) for n in parts for _ in range(COUNTS[n.split(" - ")[0]])]
            lay = pack(items, W, D)
            if not lay:
                break
            best = (sets, lay)
        if not best:
            continue
        sets, lay = best
        tris = [parts[n][0] + np.array([cx - W / 2, cy - D / 2, 0.0]) for n, cx, cy in lay]
        fn = f"plate_{pid}.stl"
        write_stl(os.path.join(out, fn), tris, pid)
        a = np.concatenate([t.reshape(-1, 3) for t in tris])
        size = [round(float(x), 1) for x in (a.max(0) - a.min(0))]
        plan.append({"printer": pid, "name": pname, "file": fn, "sets": sets, "parts": len(lay), "plate_mm": size, "tallest_mm": round(tallest, 1)})
        print(f"{pname}: {sets} סטים, {len(lay)} חלקים, {size}")
    json.dump(plan, open(os.path.join(out, "plan.json"), "w"), ensure_ascii=False, indent=1)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
