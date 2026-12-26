#!/usr/bin/env python3
"""המרת STL בינארי ל-3MF: קובץ הדפסה שנפתח ישירות ב-Bambu Studio, PrusaSlicer, OrcaSlicer ו-Cura.

3MF שומר יחידות (מ"מ), קודקודים משותפים ושם, ולכן אין שאלה של קנה מידה בפתיחה.
שימוש: python3 topo/to_3mf.py models/eretz-mini-terraced.stl "ארץ ישראל, מיניאטורה"
"""
import struct, sys, zipfile
from pathlib import Path
from xml.sax.saxutils import escape
import numpy as np

TYPES = ('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
         '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
         '<Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
RELS = ('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')


def convert(stl, title):
    b = Path(stl).read_bytes()
    n = struct.unpack("<I", b[80:84])[0]
    v = np.frombuffer(b, dtype=np.dtype([("n", "<f4", 3), ("v", "<f4", (3, 3)), ("a", "<u2")]), count=n, offset=84)["v"]
    pts, idx = np.unique(np.round(v.reshape(-1, 3), 4), axis=0, return_inverse=True)
    tri = idx.reshape(-1, 3)
    tri = tri[(tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])]
    pts = pts - [pts[:, 0].min(), pts[:, 1].min(), 0]  # הפינה ב-0,0 והתחתית על המשטח
    xml = ['<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="he" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">',
           f'<metadata name="Title">{escape(title)}</metadata><metadata name="Application">ModelMadpeset</metadata>',
           f'<resources><object id="1" type="model" name="{escape(title)}"><mesh><vertices>']
    xml += [f'<vertex x="{x:g}" y="{y:g}" z="{z:g}"/>' for x, y, z in pts.tolist()]
    xml.append("</vertices><triangles>")
    xml += [f'<triangle v1="{a}" v2="{b_}" v3="{c}"/>' for a, b_, c in tri.tolist()]
    xml.append('</triangles></mesh></object></resources><build><item objectid="1"/></build></model>')
    out = Path(stl).with_suffix(".3mf")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", TYPES)
        z.writestr("_rels/.rels", RELS)
        z.writestr("3D/3dmodel.model", "\n".join(xml))
    print(out.name, f"{len(pts):,} קודקודים, {len(tri):,} משולשים, {out.stat().st_size / 1024:.0f} KB,",
          "מידות", np.ptp(pts, axis=0).round(1).tolist())


if __name__ == "__main__":
    convert(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else Path(sys.argv[1]).stem)
