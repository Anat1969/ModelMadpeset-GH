// תרחישי משתמש: בודקים את הסדר יצירה, בדיקה, הדפסה, וסידור כמה חלקים על פלטה.
// הרצה: node tests/scenarios.cjs <כתובת> <קובץ STL לדוגמה> <תיקיית צילומים>
const { chromium } = require("playwright");
const [url = "http://localhost:8765/index.html", stl, out = "/tmp"] = process.argv.slice(2);
const results = [];
const ok = (name, cond, note = "") => { results.push({ name, pass: !!cond, note }); console.log(`${cond ? "עבר" : "נכשל"}: ${name}${note ? " (" + note + ")" : ""}`); };

(async () => {
  const b = await chromium.launch();
  for (const [vn, vp] of [["מחשב", { width: 1440, height: 900 }], ["נייד", { width: 390, height: 844 }]]) {
    const tag = vn === "מחשב" ? "d" : "m";
    const p = await b.newPage({ viewport: vp });
    const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(url, { waitUntil: "networkidle" }); await p.waitForTimeout(2500);
    const stageOn = async () => p.$eval("#stages .on", (e) => e.dataset.stage).catch(() => null);

    // 0. פתיחה: שלוש דרכים ברורות
    ok(`${vn} | פתיחה: שלוש דרכים`, (await p.$$("#doors .door")).length === 3);
    ok(`${vn} | פתיחה: כל הכפתורים נראים`, await p.$eval("#pickBtn", (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom <= innerHeight + 400; }));
    await p.screenshot({ path: `${out}/${tag}-0-start.png` });

    // 1. יש לי קובץ: בחירה, בדיקה, הדפסה
    await p.setInputFiles("#fileInput", stl); await p.waitForTimeout(1500);
    ok(`${vn} | קובץ: עובר לבדיקה`, (await stageOn()) === "check");
    ok(`${vn} | קובץ: יש פסק דין`, /הדפסה|אפשר|בעיה|מוכן/.test(await p.textContent("#verdict")), (await p.textContent("#verdict")).trim());
    await p.screenshot({ path: `${out}/${tag}-1-check.png` });
    await p.click('[data-stage="print"]'); await p.waitForTimeout(500);
    ok(`${vn} | קובץ: שלב הדפסה עם הורדה`, await p.isEnabled("#dlPrint"));
    await p.screenshot({ path: `${out}/${tag}-1-print.png` });

    // 2. אין לי קובץ: יצירה מתמונה
    await p.goto(url, { waitUntil: "networkidle" }); await p.waitForTimeout(2000);
    await p.click("#makeBtn"); await p.waitForTimeout(1200);
    ok(`${vn} | יצירה: נפתח מסך היצירה`, (await stageOn()) === "create" && await p.isVisible("#maker"));
    await p.screenshot({ path: `${out}/${tag}-2-create.png` });

    // 3. כמה חלקים: סימון, כמות, סידור
    await p.goto(url, { waitUntil: "networkidle" }); await p.waitForTimeout(2000);
    await p.click("#plateBtn"); await p.waitForTimeout(500);
    ok(`${vn} | פלטה: נפתחת הספרייה`, (await stageOn()) === "library");
    await p.locator(".folder", { hasText: "שח מט" }).click().catch(() => {}); await p.waitForTimeout(1500);
    const rows = p.locator("#files li[data-id]");
    const n = await rows.count();
    ok(`${vn} | פלטה: יש חלקים לסימון`, n >= 2, `${n} שורות`);
    for (const name of ["חייל - בסיס", "חייל - גוף"]) {
      const row = rows.filter({ hasText: name }).first();
      await row.locator('input[type=checkbox]').check();
      await row.locator(".qty").fill("4");
    }
    await p.waitForTimeout(300);
    ok(`${vn} | פלטה: סרגל הסידור מציג סיכום`, /חלקים/.test(await p.textContent("#plateSum")), (await p.textContent("#plateSum")).trim());
    await p.screenshot({ path: `${out}/${tag}-3-select.png` });
    await p.click("#arrangeBtn"); await p.waitForFunction(() => /פלטה: /.test(document.querySelector("#fileTitle").textContent), null, { timeout: 20000 }).catch(() => {}); await p.waitForTimeout(500);
    ok(`${vn} | פלטה: עובר לבדיקה עם קובץ משולב`, (await stageOn()) === "check" && /פלטה: 8 חלקים/.test(await p.textContent("#fileTitle")), (await p.textContent("#fileTitle")).trim());
    await p.screenshot({ path: `${out}/${tag}-3-plate.png` });

    // 4. דוגמה
    await p.goto(url, { waitUntil: "networkidle" }); await p.waitForTimeout(2000);
    await p.click("#demoBtn"); await p.waitForTimeout(2500);
    ok(`${vn} | דוגמה: נפתחת לבדיקה`, (await stageOn()) === "check");
    ok(`${vn} | בלי שגיאות בקונסול`, errs.length === 0, errs.slice(0, 2).join(" | "));
    await p.close();
  }
  await b.close();
  const bad = results.filter((r) => !r.pass);
  console.log(`\nסה"כ ${results.length}, נכשלו ${bad.length}`);
  process.exit(bad.length ? 1 : 0);
})();
