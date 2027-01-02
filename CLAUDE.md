# ModelMadpeset-GH

אפליקציית בקרה לקבצי הדפסה תלת־ממדית, וספרייה שלהם.
הכללים הכלליים: https://github.com/Anat1969/Claude-GH

- אפליקציה סטטית: `index.html`, `style.css`, `js/app.js` (תצוגה, כלים למודל, בחירת חלקים, ספרייה), `js/analyze.js` (ניתוח רשת: אטימות, חלקים, תליות, דפנות, פין ושקע), `js/analyze-worker.js` (הניתוח רץ ברקע), `js/advisor.js` (עוזר הבדיקות: חמש שאלות, לכל בדיקה למה, מה לעשות ואיך נבדק), `js/pack.js` (סידור חלקים על פלטה), `js/library.js` (ספרייה, נושאים, גרסאות, מקור), `js/menorah.js` (חנוכיית בתים פרמטרית), `js/detect.js` (זיהוי בתים מתמונה), `js/make.js` (תבליט, צללית ו-STL, manifold-3d), `js/maker.js` (מסך היצירה).
- כל סף של בדיקה נכתב ב-`js/advisor.js` יחד עם ההסבר שלו. בדיקה חדשה מקבלת `why` ו-`how`, ובדיקת יחידה ב-`tests/analyze.test.mjs` (`node tests/analyze.test.mjs`).
- ספרייה: גרסאות ב-`meta.vgroup` ו-`meta.version`, מקור הקובץ ב-`meta.source`, תמונה ממוזערת ב-`meta.thumb`, תוצאת הבדיקה ב-`meta.check`. מחיקה תמיד רכה, עם ביטול. בלי `confirm()` ובלי `prompt()`.
- קבצים מובנים: `models/index.json`. כלי השחמט ב-`models/chess/`.
- Supabase משותף `ktqmwpbzcnzkhjskqisy`, קידומת `madpeset_`, דלי `madpeset-files`, פונקציות `madpeset-api` (כתיבה לספרייה) ו-`madpeset-detect` (זיהוי בתים מתמונה, ובמצב `side` עומק מתמונה מהצד; Gemini ואז Claude).
- מודל טופוגרפי: `topo/build_israel.py`, הנוסחה ב-`topo/SCALE.md`. כל שינוי בנוסחה נכתב שם.
- סדר המסכים ותרחישי המשתמש: `docs/SCENARIOS.md`. שלוש דרכים להתחיל (יש לי קובץ, אין לי קובץ, יש לי כמה חלקים), ואז תמיד יצירה, בדיקה, הדפסה. הבדיקה האוטומטית: `tests/scenarios.cjs`. סידור כמה חלקים על פלטה ב-`js/app.js` (`arrangeBtn`) וב-`js/pack.js`. הכלים והלוחות של השחמט: `chess/PLAN.md`.
