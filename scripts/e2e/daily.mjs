// Daily review (温习) end to end at iPhone size with real touch, then iPad and PC sizes.
// Needs the dev server (the sign-in wall is off there, and the test reads the app's own modules).
// Usage: npm run test:daily [-- <url> <screenshot folder>]
// Browser: Edge on Windows, or set CHROME to a Chrome / chrome-headless-shell (Linux: also --no-sandbox is added).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const [, , base = "http://localhost:5173/xiezi/", outDir = fs.mkdtempSync(path.join(os.tmpdir(), "xz-daily-shots-"))] = process.argv;
fs.mkdirSync(outDir, { recursive: true });
const browser = process.env.CHROME || ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "xz-daily-"));
const PORT = 9337;
const args = ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--mute-audio", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`, "about:blank"];
if (process.platform === "linux") args.unshift("--no-sandbox", "--disable-dev-shm-usage");
const proc = spawn(browser, args, { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 60; i++) { try { targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json(); break; } catch { await sleep(250); } }
const ws = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0, where = "";
const pending = new Map(), errors = [], results = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (pending.has(m.id)) { pending.get(m.id)(m.result || m.error); pending.delete(m.id); return; }
  if (m.method === "Runtime.exceptionThrown") errors.push(`[${where}] ${m.params.exceptionDetails.exception?.description?.split("\n")[0]}`);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") errors.push(`[${where}] console.error: ${m.params.args.map((a) => a.value ?? a.description).join(" ").slice(0, 160)}`);
});
const send = (method, params = {}) => new Promise((r) => {
  const my = ++id;
  pending.set(my, r);
  ws.send(JSON.stringify({ id: my, method, params }));
  setTimeout(() => { if (pending.has(my)) { pending.delete(my); r({ timeout: true }); } }, 60000);
});
const js = async (code) => {
  const r = await send("Runtime.evaluate", { expression: `(async () => { ${code} })()`, awaitPromise: true, returnByValue: true });
  if (r?.exceptionDetails) return { error: r.exceptionDetails.exception?.description?.split("\n")[0] };
  return r?.result?.value;
};
const check = (name, ok, info = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${info !== "" ? `  (${typeof info === "string" ? info : JSON.stringify(info)})` : ""}`);
const shot = async (name) => { const s = await send("Page.captureScreenshot", { format: "png" }); if (s?.data) fs.writeFileSync(path.join(outDir, name + ".png"), Buffer.from(s.data, "base64")); };
const go = async (hash, wait = 900) => { await send("Page.navigate", { url: base + "#/" }); await sleep(300); await send("Page.navigate", { url: base + hash }); await sleep(wait); };
const waitFor = async (code, ms = 3000) => { for (let t = 0; t < ms; t += 50) { if (await js(code)) return true; await sleep(50); } return false; };

// The app's own modules (the dev server serves the same instances the page uses).
const M = `const st = await import(location.origin + '/xiezi/src/srs/store.js'); const dl = await import(location.origin + '/xiezi/src/srs/daily.js');`;
const logLen = () => js(`${M} return st.allEvents().length;`);
// The newest answer, suspend or unsuspend (seeds sit in their own log document, so the log's last item is not always the newest).
const LAST = `st.allEvents().filter(e => e[2] !== 'K').sort((a, b) => a[1] - b[1]).at(-1)`;
const counts = () => js(`return [...document.querySelectorAll('.dy-counts .n')].map(n => +n.textContent)`);
const current = () => js(`return (document.querySelector('.dy-hz,.dy-back .hz')?.textContent || document.querySelector('.dy-en')?.textContent || (document.querySelector('#dyPlay') ? 'listen' : '')).trim()`);
const rect = (sel) => js(`const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top, bottom: r.bottom, h: r.height };`);

const phone = async () => {
  await send("Emulation.setDeviceMetricsOverride", { width: 393, height: 852, deviceScaleFactor: 3, mobile: true });
  await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" });
};
const desk = async (w, h) => {
  await send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
};
const touch = (type, x, y) => send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 1 }] });
const tap = async (sel, wait = 350) => {
  const r = await rect(sel);
  if (!r) return false;
  const y = sel === "#dyCard" ? r.bottom - 24 : r.y; // the card's edge, clear of its play button
  await touch("touchStart", r.x, y); await sleep(40); await touch("touchEnd"); await sleep(wait);
  return true;
};
const swipe = async (dx, steps = 10) => {
  const r = await rect("#dyCard");
  const x = r.x, y = r.top + 60;
  await touch("touchStart", x, y);
  for (let i = 1; i <= steps; i++) { await touch("touchMove", x + (dx * i) / steps, y); await sleep(16); }
  await touch("touchEnd");
  await sleep(550);
};
const key = async (k, code) => {
  const text = k.length === 1 ? k : undefined;
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, text, windowsVirtualKeyCode: k === " " ? 32 : k.toUpperCase().charCodeAt(0) });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: k === " " ? 32 : k.toUpperCase().charCodeAt(0) });
  await sleep(450);
};

await send("Runtime.enable"); await send("Page.enable");

try {
  /* 0. A fresh device whose lesson progress arrives from another device: 30 words known well, 10 right only once */
  where = "setup";
  await phone();
  await go("", 2500);
  const seeded = await js(`${M}
    const pr = await import(location.origin + '/xiezi/src/progress/store.js');
    const words = dl.allWords().slice(0, 40).map(w => w.w);
    const now = Date.now();
    words.forEach((w, i) => pr.applyRemoteItem('f:' + w, { 'dev-other': i < 30
      ? { n: 3, ok: 3, miss: 0, last: now - 10 * 864e5, lastOk: true, streak: 2 }
      : { n: 1, ok: 1, miss: 0, last: now - 864e5, lastOk: true, streak: 1 } }));
    pr.remoteDone();
    return words.filter(w => pr.get('f:' + w)?.n).length;`);
  check("setup: lesson progress for 40 words", seeded === 40, seeded);

  /* 1. Home and the overview */
  where = "home";
  await go("", 1500);
  const meta = await js(`return document.querySelector('#dailyMeta')?.textContent`);
  check("Home: Daily row shows what is waiting", /new|review/.test(meta || ""), meta);
  where = "overview";
  await go("#/daily", 1500);
  const note = await js(`return document.querySelector('.dy-today .dy-note:last-child')?.textContent`);
  check("known words joined as reviews (30 words × 2 card types)", /60 cards you already know/.test(note || ""), note);
  const big = await js(`return [...document.querySelectorAll('.dy-big b')].map(b => +b.textContent)`);
  check("overview: 20 new, 0 learning, 60 to review", JSON.stringify(big) === "[20,0,60]", big);
  check("opening again adds nothing twice", (await go("#/daily", 1200), await js(`return document.querySelector('.dy-today .dy-note:last-child')?.textContent`))?.includes("FSRS"));
  await shot("1-overview-iphone");

  /* 2. Study with touch: tap to show, buttons in the thumb zone, swipe to grade */
  where = "study";
  await go("#/daily/study", 1200);
  const first = await current();
  check("study: a card is shown", !!first, first);
  await shot("2-card-front-iphone");
  const bar0 = await rect("#dyShow");
  check("Show answer sits in the lower part of the screen", bar0 && bar0.top > 852 * 0.6, bar0 && Math.round(bar0.top));
  await tap("#dyCard");
  const grades = await js(`return [...document.querySelectorAll('.dy-g')].map(b => b.textContent.replace(/\\s+/g, ' ').trim())`);
  check("tap on the card shows the answer and four grades", grades?.length === 4, grades);
  check("each grade shows when the card comes back", grades?.every((g) => /^(<1m|\d+m|[\d.]+h|\d+d|[\d.]+mo|[\d.]+y)/.test(g)), grades);
  const g3 = await rect(".dy-g.g3");
  check("grade buttons are big enough for a thumb (≥ 56px) and low on the screen", g3 && g3.h >= 56 && g3.top > 852 * 0.6, g3 && [Math.round(g3.h), Math.round(g3.top)]);
  await shot("3-card-back-iphone");

  let n0 = await logLen();
  await swipe(40);
  check("a short drag springs back without grading", (await logLen()) === n0 && (await js(`return !!document.querySelector('.dy-g')`)));
  await swipe(170);
  const afterRight = await js(`${M} const e = ${LAST}; return e && e[2];`);
  check("swipe right grades Good", (await logLen()) === n0 + 1 && afterRight === 3, afterRight);
  check("the next card comes in", await waitFor(`return !!document.querySelector('#dyShow')`));
  await tap("#dyShow");
  await swipe(-170);
  check("swipe left grades Again", (await js(`${M} return ${LAST}[2]`)) === 1);
  await tap("#dyShow");
  await tap(".dy-g.g2");
  check("tapping Hard grades Hard", (await js(`${M} return ${LAST}[2]`)) === 2);
  const beforeUndo = await logLen();
  await tap("#dyUndo");
  check("Undo takes back the last answer and shows that card again", (await logLen()) === beforeUndo - 1 && !!(await js(`return document.querySelector('#dyShow')`)));
  await tap("#dyShow");
  await tap("#dySusp", 600);
  check("Suspend card saves a suspend", (await js(`${M} return ${LAST}[2]`)) === "S");
  const hint = await js(`return localStorage.getItem('xz-dy-hint')`);
  check("the swipe hint was shown (only the first few times)", +hint >= 1 && +hint <= 5, hint);

  /* 3. Reduced motion: no animations, answers move on at once */
  where = "reduced motion";
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await tap("#dyShow", 100);
  const was = await current();
  const t = Date.now();
  await tap(".dy-g.g4", 60);
  const moved = await waitFor(`return !!document.querySelector('#dyShow')`, 1000);
  check("reduced motion: the next card is there at once", moved && Date.now() - t < 700, `${Date.now() - t}ms, was ${was}`);
  await send("Emulation.setEmulatedMedia", { features: [] });

  /* 4. Saved on the device: a reload keeps every answer */
  where = "reload";
  const kept = await logLen();
  await send("Page.reload"); await sleep(2500);
  check("answers are kept after a reload", (await logLen()) === kept, kept);
  await go("#/daily", 1200);
  const today = await js(`return document.querySelector('.dy-today .dy-note:last-child')?.textContent`);
  check("overview counts today's answers", /\d+ answers? today/.test(today || ""), today);

  /* 5. Stats and Suspended */
  where = "stats";
  await go("#/daily/stats", 1200);
  const stats = await js(`return document.querySelector('.dy-stats')?.textContent.replace(/\\s+/g, ' ')`);
  check("stats: cards, forecast, suspended list", /new/.test(stats || "") && /Suspended/.test(stats || "") && !!(await js(`return document.querySelectorAll('.dy-col').length === 30`)), (stats || "").slice(0, 120));
  await shot("4-stats-iphone");
  await tap("[data-un]", 600);
  check("Unsuspend brings the card back", (await js(`${M} return ${LAST}[2]`)) === "U");

  /* 6. Settings */
  where = "settings";
  await go("#/daily/settings", 1200);
  await shot("5-settings-iphone");
  await js(`const i = document.querySelector('#dyNew'); i.value = 3; i.dispatchEvent(new Event('change', { bubbles: true }));`);
  await tap('[data-type="c"]', 500);
  const set = await js(`${M} return st.settings()`);
  check("settings: new cards a day and Recall are saved", set?.newPerDay === 3 && set?.types?.c === true, set && [set.newPerDay, set.types]);
  await go("#/daily", 1200);
  const big2 = await js(`return [...document.querySelectorAll('.dy-big b')].map(b => +b.textContent)`);
  check("with Recall on, known words get Recall cards too (more to review)", big2?.[2] > 60, big2);
  check("new cards follow the lower daily limit", big2?.[0] <= 3, big2);

  /* 7. Another device's answers merge in (as sync delivers them) */
  where = "merge";
  const merged = await js(`${M}
    const id = 'r:' + dl.allWords()[100].w, day = Math.floor((Date.now() - new Date().getTimezoneOffset() * 6e4 - 4 * 36e5) / 864e5);
    st.applyRemote('dev-other_' + day, { dev: 'dev-other', day, r: JSON.stringify([[id, Date.now() - 5000, 4, 0.9]]) });
    st.remoteDone();
    return st.state().cards.get(id)?.state;`);
  check("another device's answer is replayed here (card becomes a review card)", merged === 2, merged);

  /* 8. Finishing: work through everything until the end screen */
  where = "finish";
  await js(`${M} st.setSettings({ newPerDay: 0, maxReviews: 5 });`);
  await go("#/daily/study", 1000);
  let guard = 0;
  while (guard++ < 80 && (await js(`return !!document.querySelector('#dyShow')`))) {
    await tap("#dyShow", 120);
    await tap(".dy-g.g4", 300);
  }
  const fin = await js(`return document.querySelector('.dy-fin')?.textContent.replace(/\\s+/g, ' ').trim()`);
  check("the end screen comes after the last card", /Finished for now|All done/.test(fin || ""), fin);
  await shot("6-finished-iphone");

  /* 9. PC: keyboard */
  where = "keyboard";
  await js(`${M} st.setSettings({ newPerDay: 20, maxReviews: 200 });`);
  await desk(1440, 900);
  await go("#/daily/study", 1200);
  const k0 = await logLen();
  await key(" ", "Space");
  check("PC: Space shows the answer", !!(await js(`return document.querySelector('.dy-g')`)));
  const fine = await js(`return matchMedia('(hover: hover) and (pointer: fine)').matches`);
  check("PC: key numbers show on the grades (when the browser reports a mouse)", !fine || (await js(`return getComputedStyle(document.querySelector('.dy-g kbd')).display !== 'none'`)), fine ? "mouse" : "this browser reports no mouse: skipped");
  await shot("7-card-back-pc");
  await key("3", "Digit3");
  const k1 = await logLen(), lastG = await js(`${M} return ${LAST}[2]`);
  check("PC: 3 grades Good", k1 === k0 + 1 && lastG === 3, { added: k1 - k0, last: lastG });
  await key("z", "KeyZ");
  check("PC: Z undoes", (await logLen()) === k0);

  /* 10. Every Daily screen at every size: no sideways scroll, nothing too small to tap */
  where = "layout";
  const sizes = [["iPhone 16", 393, 852, true], ["iPhone SE", 375, 667, true], ["Mi Pad portrait", 800, 1280, true], ["Mi Pad landscape", 1280, 800, true], ["PC", 1440, 900, false]];
  for (const [name, w, h, mobile] of sizes) {
    if (mobile) { await phone(); await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 2, mobile: true }); } else await desk(w, h);
    for (const hash of ["#/daily", "#/daily/study", "#/daily/stats", "#/daily/settings"]) {
      await go(hash, 1000);
      if (hash.endsWith("study")) { await js(`document.querySelector('#dyShow')?.click()`); await sleep(400); }
      const bad = await js(`const out = { over: document.documentElement.scrollWidth - innerWidth, small: [] };
        for (const b of document.querySelectorAll('#dailyBody button, #dailyBody a, #dailyBody input')) {
          const r = b.getBoundingClientRect();
          if (!r.width || b.closest('.char-link') || b.classList.contains('char-link')) continue;
          if (r.height < 43.5 && b.type !== 'range') out.small.push((b.id || b.className || b.tagName) + ' ' + Math.round(r.height));
        }
        if (location.hash.endsWith('study')) { const bar = document.querySelector('.dy-bar').getBoundingClientRect(); out.barOff = bar.bottom > innerHeight + 1; }
        return out;`);
      check(`${name} ${hash}: fits, taps ≥ 44px${hash.endsWith("study") ? ", grades on screen" : ""}`, bad && bad.over <= 0 && !bad.small.length && !bad.barOff, bad);
      if (name === "iPhone SE" && hash.endsWith("study")) await shot("8-card-back-iphone-se");
      if (name === "Mi Pad landscape" && hash.endsWith("study")) await shot("9-card-back-mipad");
    }
  }
} finally {
  console.log(results.join("\n"));
  const fails = results.filter((r) => r.startsWith("FAIL")).length;
  console.log(`\n${results.length - fails} passed, ${fails} failed.`);
  console.log(errors.length ? `\nJS errors:\n${[...new Set(errors)].join("\n")}` : "No JS errors.");
  console.log(`Screenshots: ${outDir}`);
  ws.close();
  proc.kill();
  process.exitCode = fails || errors.length ? 1 : 0;
}
