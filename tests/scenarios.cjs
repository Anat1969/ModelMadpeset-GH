// תרחישי משתמש: בודקים את הסדר יצירה, בדיקה, הדפסה, וסידור כמה חלקים על פלטה.
// הרצה: node tests/scenarios.cjs <כתובת> <קובץ STL לדוגמה> <תיקיית צילומים>
const { chromium } = require("playwright");
const [url = "http://localhost:8765/index.html", stl = require("path").join(__dirname, "../models/chess/rook-body.stl"), out = "/tmp"] = process.argv.slice(2);
const results = [];
const ok = (name, cond, note = "") => { results.push({ name, pass: !!cond, note }); console.log(`${cond ? "עבר" : "נכשל"}: ${name}${note ? " (" + note + ")" : ""}`); };

(async () => {
  const b = await chromium.launch();
  for (const [vn, vp] of [["מחשב", { width: 1440, height: 900 }], ["נייד", { width: 390, height: 844 }]]) {
    const tag = vn === "מחשב" ? "d" : "m";
    const p = await b.newPage({ viewport: vp });
    const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto(url, { waitUntil: "networkidle" }); await p.waitForTimeout(2500);
    const ready = () => p.waitForFunction(() => !document.querySelector("#keyNums").hidden, null, { timeout: 60000 }).then(() => p.waitForTimeout(400));
    const stageOn = async () => p.$eval("#stages .on", (e) => e.dataset.stage).catch(() => null);

    // 0. פתיחה: שלוש דרכים ברורות
    ok(`${vn} | פתיחה: שלוש דרכים`, (await p.$$("#doors .door")).length === 3);
    ok(`${vn} | פתיחה: כל הכפתורים נראים`, await p.$eval("#pickBtn", (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.bottom <= innerHeight + 400; }));
    await p.screenshot({ path: `${out}/${tag}-0-start.png` });

    // 1. יש לי קובץ: בחירה, בדיקה, הדפסה
    await p.setInputFiles("#fileInput", stl); await ready();
    ok(`${vn} | קובץ: עובר לבדיקה`, (await stageOn()) === "check");
    ok(`${vn} | קובץ: יש פסק דין`, /להדפיס|מוכן|לתקן|תקלה/.test(await p.textContent("#verdict")), (await p.textContent("#verdict")).trim());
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
    await p.locator(".folder", { hasText: "שחמט גאומטרי" }).click(); await p.waitForTimeout(600);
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
    await p.click("#arrangeBtn"); await p.waitForFunction(() => /פלטה: /.test(document.querySelector("#fileTitle").textContent), null, { timeout: 20000 }).catch(() => {}); await ready();
    ok(`${vn} | פלטה: עובר לבדיקה עם קובץ משולב`, (await stageOn()) === "check" && /פלטה: 8 חלקים/.test(await p.textContent("#fileTitle")), (await p.textContent("#fileTitle")).trim());
    await p.screenshot({ path: `${out}/${tag}-3-plate.png` });

    // 3א. העוזר בודק את החיבור: פין מול שקע באותו קובץ
    ok(`${vn} | חיבור: פין ושקע נמדדו`, /מרווח/.test(await p.textContent('.grp[data-g="join"]')));
    // 3ב. כלים למודל: בחירה בלחיצה, מחיקה, וביטול
    const parts = () => p.textContent("#keyNums div:nth-child(4) b");
    await p.click('[data-view="top"]'); await p.waitForTimeout(300);
    const hit = await p.evaluate(() => { const r = document.querySelector("#view").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    let picked = false;
    for (let dx = -200; dx <= 200 && !picked; dx += 8) { await p.mouse.click(hit.x + dx, hit.y); picked = await p.isVisible("#selbar"); }
    ok(`${vn} | כלים: לחיצה על חלק בוחרת אותו`, picked, (await p.textContent("#selName").catch(() => "")).trim());
    await p.screenshot({ path: `${out}/${tag}-3-selected.png` });
    await p.click('[data-tool="sel-del"]'); await p.waitForFunction(() => document.querySelector("#keyNums div:nth-child(4) b")?.textContent.trim() === "7", null, { timeout: 20000 }).catch(() => {});
    ok(`${vn} | כלים: מחיקת חלק`, (await parts()).trim() === "7", await parts());
    await p.click('[data-tool="undo"]'); await p.waitForFunction(() => document.querySelector("#keyNums div:nth-child(4) b")?.textContent.trim() === "8", null, { timeout: 20000 }).catch(() => {});
    ok(`${vn} | כלים: ביטול מחזיר את החלק`, (await parts()).trim() === "8", await parts());
    const show = p.locator("[data-show]:visible").first();
    if (await show.count()) { await show.click(); await p.waitForTimeout(300); ok(`${vn} | בדיקה: הצגת הבעיה על המודל`, await p.isVisible("#issue")); }

    // 3ג. ספרייה: חיפוש בכל התיקיות, ופרטי קובץ
    await p.click('[data-stage="library"]'); await p.fill("#libSearch", "צריח"); await p.waitForTimeout(400);
    ok(`${vn} | ספרייה: חיפוש מוצא בכל התיקיות`, (await p.locator("#files > li[data-id]").count()) >= 2 && /תוצאות/.test(await p.textContent("#folderBar")));
    await p.locator('#files > li[data-id] [data-a="info"]').first().click(); await p.waitForTimeout(200);
    ok(`${vn} | ספרייה: מגירת פרטים נפתחת`, await p.isVisible(".drawer"));
    await p.screenshot({ path: `${out}/${tag}-3-search.png` });

    // 4. דוגמה
    await p.goto(url, { waitUntil: "networkidle" }); await p.waitForTimeout(2000);
    await p.click("#demoBtn"); await ready();
    ok(`${vn} | דוגמה: נפתחת לבדיקה`, (await stageOn()) === "check");
    ok(`${vn} | בלי שגיאות בקונסול`, errs.length === 0, errs.slice(0, 2).join(" | "));
    await p.close();
  }
  await b.close();
  const bad = results.filter((r) => !r.pass);
  console.log(`\nסה"כ ${results.length}, נכשלו ${bad.length}`);
  process.exit(bad.length ? 1 : 0);
})();
