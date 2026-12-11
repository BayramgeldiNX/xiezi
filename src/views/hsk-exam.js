// HSK mock exam: one real paper sat like the real exam, at #/hsk/mock/<paper>. State: src/hsk/run.js (pure).
// This file draws it, plays the listening, runs the clock and saves the sitting (localStorage xz-hsk-run).
//
// Listening: the recording runs once from start to end by itself (each question twice, then a pause to answer),
// no pause and no replay, and the screen follows it. Leaving the app stops it; coming back starts the question
// that was playing again. After the recording there are CHECK_MINUTES to check, then reading and writing each
// run on their own clock. Time running out moves on, like the real exam.
import { $, $$, esc } from "../lib/util.js";
import { icon } from "../lib/icons.js";
import { clearWriters } from "../lib/draw.js";
import * as screen from "../lib/screen.js";
import * as R from "../hsk/run.js";
import { LEVELS, PASS, CHECK_MINUTES, minutesOf, partName } from "../hsk/format.js";
import { grade, isAnswered } from "../hsk/grade.js";
import { getPaper, getAssets, lastStatus } from "../hsk/papers.js";
import { saveSitting } from "../hsk/store.js";
import { drawQuestion, player, wait, qLabel, spokenLines, whyNoPapers } from "./hsk-q.js";
import { openAccount } from "./account.js";

const KEY = "xz-hsk-run";
const GAP = { judge: 7000, pick: 7000, choice: 9000 };   // time to answer after a question's second play
let S = null;

const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
export function savedMock() {
  try { const r = JSON.parse(localStorage.getItem(KEY) || "null"); return r && r.v === R.VERSION ? { paper: r.paper, stage: r.stage } : null; } catch { return null; }
}
const clearSaved = () => { try { localStorage.removeItem(KEY); } catch {} };
function persist() {
  if (!S?.run || S.over) return;
  try { localStorage.setItem(KEY, JSON.stringify(S.run)); } catch {}
}
const set = (run) => { S.run = run; persist(); };
const secs = () => R.sections(S.paper);
const sec = () => secs()[S.run.sec];

export async function openMock(host, id, opts) {
  const { done, leave } = opts;
  const me = S = { host, id, done, leave, paper: null, assets: null, run: null, over: false, last: null, audio: 0, pl: null, sheet: false, paused: false };
  host.innerHTML = `<div class="panel ex-card"><p class="note">Getting the paper…</p></div>`;
  const onVis = () => {
    if (S !== me) return;
    if (document.hidden) { me.pl?.stop(); persist(); me.last = null; return; }
    me.last = performance.now();
    if (me.paused) { me.paused = false; listenLoop(); }
  };
  document.addEventListener("visibilitychange", onVis);
  addEventListener("pagehide", persist);
  me.timer = setInterval(tick, 500);
  screen.onKey(keys);
  screen.onLeave(() => {
    if (S !== me) return;
    me.pl?.stop(); me.audio++; clearInterval(me.timer);
    if (me.run && !me.over) { me.run = R.settle(me.paper, me.run); persist(); }
    document.removeEventListener("visibilitychange", onVis);
    removeEventListener("pagehide", persist);
    clearWriters();
    S = null;
  });
  const paper = await getPaper(id);
  if (S !== me) return;
  if (!paper) {
    host.innerHTML = `<div class="panel ex-none"><h2>This paper didn't open</h2><p class="note">${whyNoPapers(lastStatus, true)}</p>
      <button class="btn primary" type="button" data-leave>Back</button></div>`;
    $("[data-leave]", host).addEventListener("click", leave);
    $("[data-signin]", host)?.addEventListener("click", (e) => { e.preventDefault(); openAccount(); });
    $("[data-retry]", host)?.addEventListener("click", () => openMock(host, id, opts));
    return;
  }
  me.paper = paper;
  try { me.run = R.restore(paper, localStorage.getItem(KEY)); } catch { me.run = null; }
  // A sitting left part-way opens on the cover: Continue is the tap that loads the recordings and pictures and
  // lets the phone play sound again.
  me.atCover = true;
  render();
}

/* ---------- Clock ---------- */
function tick() {
  if (!S?.run || S.over || S.atCover || document.hidden) return;
  const now = performance.now(), ms = S.last == null ? 0 : Math.min(now - S.last, 5000);
  S.last = now;
  if (S.run.stage !== "q" || S.run.left === null || !ms) return;
  const before = S.run;
  S.run = R.tick(S.paper, S.run, ms);
  if (S.run.stage !== before.stage || S.run.sec !== before.sec) { persist(); return render(); }
  S.saveIn = (S.saveIn || 0) + 1;
  if (S.saveIn >= 10) { S.saveIn = 0; persist(); }
  const c = $("#hkClock", S.host);
  if (c) { c.textContent = mmss(S.run.left); c.classList.toggle("low", S.run.left <= 300000); }
}

/* ---------- Pages ---------- */
function render() {
  clearWriters();
  const st = S.atCover ? "cover" : S.run?.stage || "cover";
  if (st === "done") return finish();
  ({ cover, card, q: question, confirm: confirmPage, self: selfPage })[st]();
  overlays();
}
const wireLeave = () => $$("[data-leave]", S.host).forEach((b) => b.addEventListener("click", () => S.leave()));

function cover() {
  const p = S.paper, lv = LEVELS[p.level], saved = S.run && S.run.stage !== "cover";
  const rows = R.sections(p).map((s) => `<tr><td>${esc(s.cn)} <span class="muted">${esc(s.en)}</span></td><td class="num">${s.questions.length} questions</td><td class="num">${s.id === "listen" ? `about ${p.sectionMinutes?.listen || 30} min` : `${minutesOf(p, s.id)} min`}</td></tr>`).join("");
  S.host.innerHTML = `<div class="panel ex-card hk-cover">
    <button class="btn ghost ex-leave" type="button" data-leave>Leave</button>
    <div class="ex-no">${esc(lv?.cn || "")}</div><h2 class="ex-title">${esc(p.title || p.id)}</h2>
    <p class="ex-sub">Real past paper · ${lv?.questions || ""} questions · pass ${PASS} / 300</p>
    <table class="ex-parts"><tbody>${rows}</tbody></table>
    <ul class="hk-rules note">
      <li>Listening runs by itself, like the real exam: each question plays twice, with no pause and no replay. Then you get ${CHECK_MINUTES} minutes to check your answers.</li>
      <li>Reading and writing each have their own clock. When time is up, the next section starts.</li>
      <li>${p.recording === "original" ? "The listening is the official recording of this exam." : "The listening is read from the official script by recorded voices."}</li>
    </ul>
    <p class="note" id="hkLoad"></p>
    <div class="controls">${saved ? `<button class="btn primary big" type="button" id="hkGo">Continue</button><button class="btn big" type="button" id="hkNew">Start again</button>` : `<button class="btn primary big" type="button" id="hkGo">开始 Start</button>`}</div>
  </div>`;
  wireLeave();
  $("#hkGo").addEventListener("click", () => go(saved ? S.run : R.begin(R.newRun({ paper: S.paper, now: Date.now() }))));
  $("#hkNew")?.addEventListener("click", () => { clearSaved(); go(R.begin(R.newRun({ paper: S.paper, now: Date.now() }))); });
}
// Start (inside the tap: phones let the page play sound only after one) once the pictures and recordings are here.
async function go(run) {
  const me = S;
  if (!me.pl) { me.pl = player(); me.pl.unlock(); }
  if (!me.assets) {
    const note = $("#hkLoad", me.host);
    $$("button", me.host).forEach((b) => (b.disabled = true));
    me.assets = await getAssets(me.paper, (d, t) => { if (note && t) note.textContent = `Getting pictures and recordings… ${d} / ${t}`; });
    if (S !== me) return;
    if (me.assets.missing && note) note.textContent = "Some recordings could not be fetched: the device's voice reads those.";
  }
  me.atCover = false; me.last = null;   // the clock runs again from here
  set(run);
  render();
  if (S.run.stage === "q" && sec().id === "listen") listenLoop();
}

function card() {
  const s = sec(), p = S.paper, i = S.run.sec;
  S.host.innerHTML = `<div class="panel ex-card">
    <button class="btn ghost ex-leave" type="button" data-leave>Leave</button>
    <div class="ex-no">${["一", "二", "三"][i]}、</div><h2 class="ex-title">${esc(s.cn)}</h2>
    <p class="ex-sub">${esc(s.en)} · ${s.questions.length} questions · ${s.id === "listen" ? "the recording sets the pace" : `${minutesOf(p, s.id)} minutes`}</p>
    ${S.run.timeUp ? `<p class="note">Time was up for the last section.</p>` : ""}
    ${s.id === "listen" ? `<p>Turn the sound on. The recording starts when you press Start and does not stop.</p>` : `<p>Skip, mark and come back inside this section. A finished section cannot be reopened.</p>`}
    <div class="controls"><button class="btn primary big" type="button" id="hkStart">开始 Start</button></div>
  </div>`;
  wireLeave();
  $("#hkStart").addEventListener("click", () => go(R.startSection(S.paper, S.run)));
}

function question() {
  const run = S.run, s = sec(), q = R.current(S.paper, run), total = s.questions.length;
  const recording = s.id === "listen" && !run.listenEnd, last = run.pos === total - 1;
  const finalSec = run.sec === secs().length - 1;
  S.host.innerHTML = `<div class="panel focus ex-q hk-q">
    <div class="q-head ex-head"><button class="q-x" type="button" data-leave aria-label="Leave" title="Leave">${icon("x")}</button>
      <div class="bar"><i style="width:${((run.pos + 1) / total) * 100}%"></i></div>
      <span class="progress">${run.pos + 1} / ${total}</span>
      <span class="ex-clock" id="hkClock">${run.left === null ? "听" : mmss(run.left)}</span>
      <button class="ex-sheet-btn" type="button" id="hkSheet" aria-label="Answer sheet" title="答题卡 Answer sheet">${icon("check")}</button></div>
    <span class="lbl">${esc(qLabel(q))}</span>
    ${recording ? `<p class="hk-now" id="hkNow" aria-live="polite">${S.status || ""}</p>` : ""}
    <div class="ex-stage" id="hkStage"></div>
    <div class="controls dock ex-dock">
      ${recording ? (run.played >= 0 && run.pos !== run.played ? `<button class="btn" type="button" id="hkFollow">Back to the recording</button>` : "") : `
      <button class="btn ghost" type="button" id="hkPrev" ${!run.pos ? "hidden" : ""}>Back</button>
      <button class="btn ghost" type="button" id="hkMark" aria-pressed="${!!run.marks[q.n]}">Mark</button>
      <button class="btn primary" type="button" id="hkNext">${last ? (finalSec ? "交卷 Hand in" : "Finish section") : "Next"}</button>`}
    </div>
  </div>`;
  wireLeave();
  drawStage();
  $("#hkSheet").addEventListener("click", () => { S.sheet = !S.sheet; overlays(); });
  $("#hkFollow")?.addEventListener("click", () => { set(R.goto(S.paper, S.run, S.run.played)); render(); });
  $("#hkPrev")?.addEventListener("click", () => { set(R.prev(S.paper, S.run)); render(); });
  $("#hkMark")?.addEventListener("click", () => { set(R.toggleMark(S.paper, S.run, q.n)); $("#hkMark").setAttribute("aria-pressed", !!S.run.marks[q.n]); });
  $("#hkNext")?.addEventListener("click", onNext);
}
function drawStage() {
  const q = R.current(S.paper, S.run), el = $("#hkStage", S.host);
  if (!q || !el) return;
  drawQuestion(el, q, {
    value: S.run.answers[q.n], assets: S.assets,
    onStart: () => set(R.startWrite(S.paper, S.run, q.n)),
    onAnswer: (v) => {
      set(R.answer(S.paper, S.run, q.n, v));
      if (q.kind !== "sentence") drawStage(); // a textarea keeps its focus
      if (S.sheet) overlays();
    },
  });
}
function onNext() {
  const run = S.run, s = sec();
  if (run.pos < s.questions.length - 1) { set(R.next(S.paper, run)); return render(); }
  const left = s.questions.filter((q) => !isAnswered(q, run.answers[q.n])).length;
  const done = () => { set(R.finishSection(S.paper, S.run)); render(); };
  if (!left || run.sec === secs().length - 1) return done();
  ask(`${left} unanswered in this section.`, "You cannot come back to it.", "Finish section", done);
}

function confirmPage() {
  const run = S.run, un = secs().map((s, i) => { const st = R.stats(S.paper, run, i); return st.total - st.answered; });
  S.host.innerHTML = `<div class="panel ex-card">
    <button class="btn ghost ex-leave" type="button" data-leave>Leave</button>
    <div class="ex-no">交卷</div><h2 class="ex-title">Hand in?</h2>
    <table class="ex-parts"><tbody>${secs().map((s, i) => `<tr><td>${esc(s.cn)} <span class="muted">${esc(s.en)}</span></td><td class="num">${un[i] ? `${un[i]} unanswered` : "all answered"}</td></tr>`).join("")}</tbody></table>
    <div class="controls"><button class="btn primary big" type="button" id="hkHand">交卷 Hand in</button><button class="btn big" type="button" id="hkBack">Back to the paper</button></div>
  </div>`;
  wireLeave();
  $("#hkHand").addEventListener("click", () => { set(R.handIn(S.paper, S.run)); render(); });
  $("#hkBack").addEventListener("click", () => { set(R.backToPaper(S.run)); render(); });
}

// HSK 4 writing part 2 is marked by hand: compare each sentence with the official model answers.
function selfPage() {
  const qs = R.sections(S.paper).flatMap((s) => s.questions).filter((q) => q.kind === "sentence" && isAnswered(q, S.run.answers[q.n]));
  const all = qs.every((q) => typeof S.run.answers[q.n].ok === "boolean");
  S.host.innerHTML = `<div class="panel ex-card hk-self">
    <div class="ex-no">书写</div><h2 class="ex-title">Mark your sentences</h2>
    <p class="note">Compare each sentence with the model answers. Right if it uses the word correctly, fits the picture and has no mistakes.</p>
    ${qs.map((q) => { const a = S.run.answers[q.n]; return `<div class="hk-selfrow" data-n="${q.n}">
      <div class="hk-selfpic">${S.assets?.pic(q.img) ? `<img src="${S.assets.pic(q.img)}" alt="">` : ""}</div>
      <div><p class="lbl">${q.n}. ${esc(q.word)}</p><p class="zh hk-mine">${esc(a.text)}</p><p class="muted zh">${esc((q.model || []).join(" / "))}</p>
      <div class="hk-ok"><button class="btn${a.ok === true ? " primary" : ""}" type="button" data-ok="1">✓ Right</button><button class="btn${a.ok === false ? " primary" : ""}" type="button" data-ok="0">✗ Wrong</button></div></div></div>`; }).join("")}
    <div class="controls"><button class="btn primary big" type="button" id="hkSelf" ${all ? "" : "disabled"}>See the result</button></div>
  </div>`;
  $$(".hk-selfrow", S.host).forEach((row) => $$("[data-ok]", row).forEach((b) => b.addEventListener("click", () => { set(R.selfMark(S.run, +row.dataset.n, b.dataset.ok === "1")); render(); })));
  $("#hkSelf").addEventListener("click", () => { set(R.selfDone(S.run)); render(); });
}

function finish() {
  if (S.over) return;
  S.over = true; S.audio++; S.pl?.stop();
  const run = S.run, g = grade(S.paper, run.answers);
  saveSitting(S.paper, run.answers, { secs: Math.round(run.spent / 1000), timeUp: run.timeUp, g });
  clearSaved();
  S.done();
}

/* ---------- Listening ---------- */
async function clip(name, lines) {
  const url = S.assets?.clip(name);
  if (url) return S.pl.play(url);
  return lines?.length ? S.pl.playLines(lines) : true;
}
const status = (t) => { S.status = t; const el = $("#hkNow", S.host); if (el) el.textContent = t; };
async function listenLoop() {
  const me = S, job = ++me.audio, live = () => S === me && me.audio === job && !me.over;
  if (!me.pl || me.run?.stage !== "q" || sec().id !== "listen" || me.run.listenEnd) return;
  if (document.hidden) { me.paused = true; return; }
  const qs = sec().questions, from = Math.max(0, me.run.played);
  const cut = () => { if (live()) me.paused = true; };
  if (me.run.played < 0) {
    status("Opening…");
    if ((await clip("intro", me.paper.script?.intro?.filter((l) => !/^（.*）$/.test(l)))) === null) return cut();
  }
  for (let i = from; i < qs.length; i++) {
    if (!live()) return;
    const q = qs[i];
    if ((i === 0 || qs[i - 1].part !== q.part) && i > me.run.played) {
      status(`${partName(q.part)} · instructions`);
      if ((await clip(`P-${q.part}`, me.paper.script?.parts?.[q.part])) === null) return cut();
      if (!live()) return;
    }
    const follow = me.run.pos === me.run.played || me.run.played < 0, keep = me.run.pos;
    set(R.playing(me.paper, me.run, i));
    if (!follow) set(R.goto(me.paper, me.run, keep)); // looking back at an earlier question: stay there
    render();
    // An original recording's clip already holds both readings; a recorded script is played twice here.
    const rounds = me.paper.recording === "original" && S.assets?.clip(String(q.n)) ? 1 : 2;
    for (let round = 1; round <= rounds; round++) {
      status(rounds === 1 ? `第${q.n}题 · playing` : `第${q.n}题 · playing ${round} of 2`);
      if ((await clip(String(q.n), spokenLines(q))) === null) return cut();
      if (!live()) return;
      await wait(round === 1 ? 1500 : 300);
    }
    status(`第${q.n}题 · answer now`);
    await wait(GAP[q.kind] || 8000);
    if (!live()) return;
  }
  status("");
  set(R.recordingDone(me.paper, me.run));
  render();
}

/* ---------- Answer sheet and "are you sure" ---------- */
function ask(title, text, yes, onYes) { S.sure = { title, text, yes, onYes }; overlays(); }
function overlays() {
  $("#hkOver", S.host)?.remove();
  if (!S.sure && !(S.sheet && S.run?.stage === "q")) return;
  const el = document.createElement("div");
  el.id = "hkOver"; el.className = "ex-scrim";
  if (S.sure) {
    const { title, text, yes, onYes } = S.sure;
    el.innerHTML = `<div class="ex-sheet ex-sure" role="alertdialog" aria-modal="true"><h3>${esc(title)}</h3><p>${esc(text)}</p>
      <div class="controls"><button class="btn big" type="button" data-no>Stay</button><button class="btn primary big" type="button" data-yes>${esc(yes)}</button></div></div>`;
    S.host.append(el);
    $("[data-yes]", el).addEventListener("click", () => { S.sure = null; overlays(); onYes(); });
    $("[data-no]", el).addEventListener("click", () => { S.sure = null; overlays(); });
  } else {
    const run = S.run;
    el.innerHTML = `<div class="ex-sheet" role="dialog" aria-modal="true" aria-label="答题卡 Answer sheet">
      <div class="ex-sheet-top"><h3>答题卡 <span class="muted">Answer sheet</span></h3><button class="btn" type="button" data-no>Close</button></div>
      ${secs().map((s, i) => `<div class="ex-row${i < run.sec ? " done" : i > run.sec ? " later" : ""}"><span class="lbl">${esc(s.cn)} ${esc(s.en)}${i < run.sec ? " · finished" : ""}</span>
        <div class="ex-bubs">${s.questions.map((q, k) => {
          const a = isAnswered(q, run.answers[q.n]);
          return `<button type="button" class="ex-bub${a ? " ans" : ""}${run.marks[q.n] ? " mk" : ""}${i === run.sec && k === run.pos ? " cur" : ""}" data-k="${k}" ${i !== run.sec ? "disabled" : ""}>${q.n}</button>`;
        }).join("")}</div></div>`).join("")}</div>`;
    S.host.append(el);
    $("[data-no]", el).addEventListener("click", () => { S.sheet = false; overlays(); });
    $$(".ex-bub:not([disabled])", el).forEach((b) => b.addEventListener("click", () => { S.sheet = false; set(R.goto(S.paper, S.run, +b.dataset.k)); render(); }));
    $(".ex-bub.cur", el)?.scrollIntoView?.({ block: "center" });
  }
  el.addEventListener("click", (e) => { if (e.target === el) { S.sheet = false; S.sure = null; overlays(); } });
}

/* ---------- Keys ---------- */
function keys(e) {
  if (!S?.run) return false;
  if (S.sure || S.sheet) { if (e.key === "Escape") { S.sure = null; S.sheet = false; overlays(); return true; } return true; }
  const click = (sel) => { const b = $(sel, S.host); if (b && !b.disabled && !b.hidden) { b.click(); return true; } return false; };
  if (e.key === "Enter") return click("#hkStart") || click("#hkGo") || click("#hkNext");
  if (S.run.stage !== "q") return false;
  if (/^[1-6]$/.test(e.key)) { const b = $$("#hkStage [data-v]", S.host)[+e.key - 1]; if (b && !b.disabled) { b.click(); return true; } return false; }
  if (e.key === "ArrowLeft") return click("#hkPrev");
  if (e.key === "ArrowRight") return click("#hkNext");
  return false;
}
