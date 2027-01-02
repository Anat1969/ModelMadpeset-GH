# ModelMadpeset-GH

אפליקציית בקרה לקבצי הדפסה תלת־ממדית, וספרייה שלהם.
הכללים הכלליים: https://github.com/Anat1969/Claude-GH

- אפליקציה סטטית: `index.html`, `style.css`, `js/app.js` (תצוגה ובקרה), `js/analyze.js` (ניתוח רשת), `js/library.js` (ספרייה ומיון לפי נושא), `js/menorah.js` (חנוכיית בתים פרמטרית), `js/detect.js` (זיהוי בתים מתמונה), `js/make.js` (תבליט, צללית ו-STL, manifold-3d), `js/maker.js` (מסך היצירה).
- Supabase משותף `ktqmwpbzcnzkhjskqisy`, קידומת `madpeset_`, דלי `madpeset-files`, פונקציות `madpeset-api` (כתיבה לספרייה) ו-`madpeset-detect` (זיהוי בתים מתמונה, ובמצב `side` עומק מתמונה מהצד; Gemini ואז Claude).
- מודל טופוגרפי: `topo/build_israel.py`, הנוסחה ב-`topo/SCALE.md`. כל שינוי בנוסחה נכתב שם.
- סדר המסכים ותרחישי המשתמש: `docs/SCENARIOS.md`. שלוש דרכים להתחיל (יש לי קובץ, אין לי קובץ, יש לי כמה חלקים), ואז תמיד יצירה, בדיקה, הדפסה. הבדיקה האוטומטית: `tests/scenarios.cjs`. סידור כמה חלקים על פלטה ב-`js/app.js` (`arrangeBtn`). הכלים והלוחות של השחמט: `chess/PLAN.md`.
