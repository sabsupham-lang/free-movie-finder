// End-to-end test of the real WORKMATE app (production build) in an iPhone
// browser profile, with two separate users, against the local Supabase
// stand-in (real PostgreSQL + real migrations + RLS).
//
//   node tests/e2e/app.e2e.cjs http://localhost:3210 <screenshot dir>
const { chromium, devices } = require("playwright");
const fs = require("node:fs");
const path = require("node:path");

const BASE = process.argv[2] || "http://localhost:3210";
const SHOTS = process.argv[3] || "/var/tmp/wm-shots";
const SETUP_CODE = process.env.WORKMATE_SETUP_CODE;
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
function check(name, ok, info = "") {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && info ? " — " + info : ""}`);
}

async function shot(page, name) {
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(SHOTS, name + ".png"), fullPage: false });
}

(async () => {
  const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  const iphone = { ...devices["iPhone 13"] };
  const ctxA = await browser.newContext({ ...iphone, timezoneId: "America/New_York", acceptDownloads: true });
  const ctxB = await browser.newContext({ ...iphone, timezoneId: "America/Chicago", acceptDownloads: true });
  const A = await ctxA.newPage();
  const B = await ctxB.newPage();
  const consoleErrors = [];
  for (const [p, who] of [[A, "A"], [B, "B"]]) {
    p.on("console", (m) => m.type() === "error" && consoleErrors.push(`${who}: ${m.text()}`));
    p.on("pageerror", (e) => consoleErrors.push(`${who} pageerror: ${e.message}`));
  }

  try {
    // --- Owner onboarding
    await A.goto(BASE + "/");
    check("signed-out visitor is sent to sign in", A.url().includes("/login"));
    await A.goto(BASE + "/setup");
    await A.getByText("Create the owner account").waitFor();
    await shot(A, "01-setup");
    await A.getByLabel("Your name").fill("Alex");
    await A.getByLabel("Email").fill("alex@example.test");
    await A.getByLabel("Password", { exact: true }).fill("correct-horse-1");
    await A.getByLabel("Confirm password").fill("correct-horse-1");
    await A.getByLabel("Owner setup code").fill("WRONG-CODE-1234");
    await A.getByRole("button", { name: "Create my account" }).click();
    await A.getByText("setup code is not correct").waitFor();
    check("wrong owner setup code is rejected", true);
    await A.getByLabel("Owner setup code").fill(SETUP_CODE);
    await A.getByRole("button", { name: "Create my account" }).click();
    await A.getByText("Save these codes now").waitFor();
    const codesA = (await A.locator(".font-mono span").allInnerTexts()).map((s) => s.trim());
    check("owner receives 8 recovery codes", codesA.length === 8 && codesA.every((c) => /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(c)));
    await shot(A, "02-recovery-codes");
    await A.getByLabel("I saved my recovery codes").check();
    await A.getByRole("button", { name: "Continue to WORKMATE" }).click();
    await A.waitForURL("**/settings**");
    check("owner is signed in after setup", true);

    // --- Owner sets hourly rate
    const rateA = A.getByLabel("Hourly rate");
    await rateA.fill("20.50");
    await A.getByRole("button", { name: "Save settings" }).click();
    await A.getByText("New shifts will use $20.50/hr").waitFor();
    check("owner can set hourly rate", true);
    await shot(A, "03-settings");

    // --- Owner clocks in
    await A.goto(BASE + "/");
    await A.getByRole("button", { name: "Clock In" }).click();
    await A.getByText("Clocked in — saved on the server.").waitFor();
    check("clock in works (server-confirmed)", true);
    await A.waitForTimeout(2200);
    const timer1 = await A.locator("text=/^\\d+:\\d{2}:\\d{2}$/").first().innerText();
    await shot(A, "04-dashboard-clocked-in");
    await A.reload();
    await A.getByText("Clocked in", { exact: true }).waitFor();
    const timer2 = await A.locator("text=/^\\d+:\\d{2}:\\d{2}$/").first().innerText();
    const secs = (t) => t.split(":").reduce((a, x) => a * 60 + Number(x), 0);
    check("reopening the app preserves the active shift and timer", secs(timer2) >= secs(timer1), `${timer1} -> ${timer2}`);
    await A.getByRole("button", { name: "Clock In" }).count().then((n) => check("no second Clock In button while active", n === 0));

    // --- Invitation
    await A.goto(BASE + "/settings");
    await A.getByRole("button", { name: "Create invitation link" }).click();
    const linkText = await A.locator(".font-mono.break-all").innerText();
    check("owner can create a one-time invitation link", /\/join#[A-Za-z0-9_-]{30,}$/.test(linkText), linkText);

    // --- Buddy joins
    await B.goto(BASE + "/join#not-a-real-token-xxxxxxxxxxxxxxxxxx");
    await B.getByText("Invitation not valid").waitFor();
    check("a bad invitation token is rejected", true);
    await B.goto(linkText);
    await B.getByText("You're invited").waitFor();
    await B.getByLabel("Your name").fill("Blake");
    await B.getByLabel("Email").fill("blake@example.test");
    await B.getByLabel("Password", { exact: true }).fill("battery-staple-2");
    await B.getByLabel("Confirm password").fill("battery-staple-2");
    await B.getByRole("button", { name: "Create my account" }).click();
    await B.getByText("Save these codes now").waitFor();
    const codesB = (await B.locator(".font-mono span").allInnerTexts()).map((s) => s.trim());
    await B.getByLabel("I saved my recovery codes").check();
    await B.getByRole("button", { name: "Continue to WORKMATE" }).click();
    await B.waitForURL("**/settings**");
    check("buddy can join with the invitation", true);
    check("buddy does not see the invite section (not owner)", (await B.getByText("Invite your buddy").count()) === 0);

    // Invitation is single-use
    const C = await (await browser.newContext({ ...iphone })).newPage();
    await C.goto(linkText);
    await C.getByText("Invitation not valid").waitFor();
    check("invitation link cannot be used twice", true);

    // Buddy sets own rate and works a shift
    await B.getByLabel("Hourly rate").fill("31.25");
    await B.getByRole("button", { name: "Save settings" }).click();
    await B.getByText("New shifts will use $31.25/hr").waitFor();
    check("buddy can set own hourly rate", true);
    await B.goto(BASE + "/");
    await B.getByRole("button", { name: "Clock In" }).click();
    await B.getByText("Clocked in — saved on the server.").waitFor();
    await B.waitForTimeout(1500);
    await B.getByRole("button", { name: "Clock Out" }).click();
    await B.getByText("Clocked out — saved on the server.").waitFor();
    check("buddy can clock in and out", true);
    await shot(B, "05-buddy-dashboard");

    // Owner clocks out
    await A.goto(BASE + "/");
    await A.getByRole("button", { name: "Clock Out" }).click();
    await A.getByText("Clocked out — saved on the server.").waitFor();
    check("clock out works (server-confirmed)", true);

    // --- Privacy in the UI
    await A.goto(BASE + "/history");
    await A.getByText("Shift history").waitFor();
    const aRows = await A.locator("text=/\\$20\\.50\\/hr/").count();
    const aSeesB = await A.locator("text=/31\\.25/").count();
    check("owner's history shows owner's shift at owner's rate", aRows >= 1);
    check("owner never sees buddy's rate or shift", aSeesB === 0);
    await B.goto(BASE + "/history");
    await B.getByText("Shift history").waitFor();
    check("buddy never sees owner's rate or shift", (await B.locator("text=/20\\.50/").count()) === 0 && (await B.locator("text=/\\$31\\.25\\/hr/").count()) >= 1);

    // --- Manual shift, edit, delete (owner)
    await A.getByRole("button", { name: "Add" }).click();
    const sheet = A.locator(".sheet");
    await sheet.getByLabel(/^Start/).fill("2026-11-30T09:00");
    await sheet.getByLabel("End", { exact: true }).fill("2026-11-30T17:30");
    await sheet.getByRole("button", { name: "Add break" }).click();
    await sheet.getByLabel("Break start").fill("2026-11-30T12:00");
    await sheet.getByLabel("Break end").fill("2026-11-30T12:30");
    const unpaidToggle = sheet.getByRole("switch").first();
    if ((await unpaidToggle.getAttribute("aria-checked")) === "true") await unpaidToggle.click();
    await sheet.getByLabel("Notes").fill("Inventory day");
    await sheet.getByText(/8h 00m paid · \$164\.00/).waitFor();
    await shot(A, "06-add-shift");
    await sheet.getByRole("button", { name: "Add shift" }).click();
    await A.getByText("Shift added.").waitFor();
    check("a missing shift can be added (8h paid after 30m unpaid break = $164.00)", (await A.getByText("$164.00").count()) >= 1);
    // overlap is rejected
    await A.getByRole("button", { name: "Add" }).click();
    await sheet.getByLabel(/^Start/).fill("2026-11-30T16:00");
    await sheet.getByLabel("End", { exact: true }).fill("2026-11-30T18:00");
    await sheet.getByRole("button", { name: "Add shift" }).click();
    await sheet.getByText("overlaps another shift").waitFor();
    check("overlapping shifts are rejected", true);
    await A.locator(".sheet").getByRole("button", { name: "Close" }).click();
    // edit
    await A.getByText("Inventory day").first().click();
    await A.locator(".sheet").getByRole("button", { name: "Edit" }).click();
    await A.locator(".sheet").getByLabel("End", { exact: true }).fill("2026-11-30T18:30");
    await A.locator(".sheet").getByLabel(/Reason for change/).fill("Stayed late");
    await A.locator(".sheet").getByRole("button", { name: "Save changes" }).click();
    await A.getByText("Shift updated.").waitFor();
    await A.locator(".sheet").getByText("Change history").waitFor();
    await A.locator(".sheet summary", { hasText: "update" }).first().click();
    const auditText = await A.locator(".sheet details").first().innerText();
    check("edits are recorded with original values", /Stayed late/.test(auditText) && /5:30:00 PM/.test(auditText) && /6:30:00 PM/.test(auditText), auditText);
    await shot(A, "07-shift-detail");
    // delete
    await A.locator(".sheet").getByRole("button", { name: "Delete" }).click();
    await A.locator(".sheet").getByRole("button", { name: "Delete" }).last().click();
    await A.getByText("Shift deleted.").waitFor();
    check("a shift can be deleted with confirmation", (await A.getByText("Inventory day").count()) === 0);

    // Re-add a shift for analytics/export
    await A.getByRole("button", { name: "Add" }).click();
    await sheet.getByLabel(/^Start/).fill("2026-12-01T22:00");
    await sheet.getByLabel("End", { exact: true }).fill("2026-12-02T06:00");
    await sheet.getByLabel("Notes").fill("=HYPERLINK(\"x\") overnight");
    await sheet.getByRole("button", { name: "Add shift" }).click();
    await A.getByText("Shift added.").waitFor();

    // --- Analytics + exports
    await A.goto(BASE + "/analytics");
    await A.getByText("Daily earnings").waitFor();
    await A.getByRole("button", { name: "All time" }).click();
    await shot(A, "08-analytics");
    const [csvDl] = await Promise.all([A.waitForEvent("download"), A.getByRole("button", { name: "CSV" }).click()]);
    const csv = fs.readFileSync(await csvDl.path(), "utf8");
    check("CSV export works", csv.replace(/^\uFEFF/, "").startsWith("date,clock_in,clock_out") && csv.includes("164.00") && csv.includes("overnight"));
    check("CSV contains only the signed-in user's shifts", !csv.includes("31.25") && csv.includes("20.5"));
    check("CSV neutralises spreadsheet formulas", csv.includes("'=HYPERLINK"));
    const [pdfDl] = await Promise.all([A.waitForEvent("download"), A.getByRole("button", { name: "PDF" }).click()]);
    const pdf = fs.readFileSync(await pdfDl.path());
    check("PDF export works", pdf.slice(0, 5).toString() === "%PDF-" && pdf.length > 3000);

    // --- Paychecks
    await A.goto(BASE + "/paychecks");
    await A.getByText("Current pay period").waitFor();
    check("paycheck projection is shown", (await A.getByText("Projected paycheck").count()) === 1);
    await shot(A, "09-paychecks");

    // --- Clock page & light theme
    await A.goto(BASE + "/clock");
    await A.getByText("Time clock").waitFor();
    await shot(A, "10-clock");
    await A.goto(BASE + "/settings");
    await A.getByRole("button", { name: "light" }).click();
    await A.getByRole("button", { name: "Save settings" }).click();
    await A.getByText("Saved.").waitFor();
    await A.goto(BASE + "/");
    await shot(A, "11-dashboard-light");
    check("light mode applies", (await A.evaluate(() => document.documentElement.dataset.theme)) === "light");

    // --- Password recovery with a code (buddy)
    await ctxB.clearCookies();
    await B.goto(BASE + "/recover");
    await B.getByLabel("Email").fill("blake@example.test");
    await B.getByLabel("Recovery code").fill(codesB[0].toLowerCase());
    await B.getByLabel("New password").fill("new-password-xyz");
    await B.getByRole("button", { name: "Reset password" }).click();
    await B.getByText("Password changed.").waitFor();
    await B.getByLabel("Recovery code").fill(codesB[0]);
    await B.getByLabel("New password").fill("another-password-1");
    await B.getByRole("button", { name: "Reset password" }).click();
    await B.locator("text=/not valid|incorrect|didn't match|do not match|Too many/i").first().waitFor();
    check("password recovery works and each code works once", true);
    await B.goto(BASE + "/login");
    await B.getByLabel("Email").fill("blake@example.test");
    await B.getByLabel("Password").fill("new-password-xyz");
    await B.getByRole("button", { name: "Sign in" }).click();
    await B.waitForURL(BASE + "/");
    check("buddy can log in with the new password", true);
    await B.goto(BASE + "/settings");
    await B.getByRole("button", { name: "Sign out", exact: true }).click();
    await B.waitForURL("**/login");
    await B.goto(BASE + "/history");
    check("logout works and protects pages", B.url().includes("/login"));

    // --- Layout: nothing overflows horizontally at iPhone width
    for (const p of ["/", "/clock", "/history", "/analytics", "/paychecks", "/settings"]) {
      await A.goto(BASE + p);
      await A.waitForTimeout(400);
      const over = await A.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check(`no horizontal overflow on ${p} (iPhone 13 width)`, over <= 1, `overflow ${over}px`);
    }

    // --- PWA basics
    const manifest = await (await A.request.get(BASE + "/manifest.webmanifest")).json();
    check("web app manifest is standalone with icons", manifest.display === "standalone" && manifest.icons.length >= 2);
    const icon = await A.request.get(BASE + "/icons/180");
    check("apple touch icon is served as PNG", icon.ok() && icon.headers()["content-type"] === "image/png");
    const sw = await A.request.get(BASE + "/sw.js");
    const swText = await sw.text();
    check("service worker is served and bypasses API/data requests", sw.ok() && swText.includes('url.origin !== self.location.origin) return') && swText.includes('startsWith("/api/")'));
    const swActive = await A.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return !!r; });
    check("service worker registers in the browser", swActive);
    const appleMeta = await A.evaluate(() => !!document.querySelector('meta[name="apple-mobile-web-app-capable"], meta[name="mobile-web-app-capable"]'));
    check("iPhone home-screen meta tags present", appleMeta);
  } catch (e) {
    check("e2e run completed", false, e.message.split("\n")[0]);
    await shot(A, "zz-failure-A").catch(() => {});
    await shot(B, "zz-failure-B").catch(() => {});
  }

  const relevant = consoleErrors.filter((e) => !/Failed to load resource: the server responded with a status of (400|401|403|406)/.test(e));
  check("no unexpected browser console errors", relevant.length === 0, relevant.slice(0, 5).join(" | "));
  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n[e2e] ${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})();
