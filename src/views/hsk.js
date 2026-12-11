// HSK (考试): mock exams on real past papers, practice by part, and the mistakes list (错题本).
//   #/hsk                         home: HSK 3 and HSK 4, their papers and parts, the mistakes count
//   #/hsk/mock/<paper>            a mock exam (hsk-exam.js)
//   #/hsk/result/<paper>          the last sitting of a paper: score and every mistake
//   #/hsk/practice/<level>/<part> one part, untimed, with the answer after each question
//   #/hsk/mistakes                the mistakes list; #/hsk/mistakes/practice practises them
// Real papers are the owner's only (src/hsk/papers.js). The drills (src/data/hsk-drills/) are for everyone.
import { $, $$, esc } from "../lib/util.js";
import { icon } from "../lib/icons.js";
import { clearWriters } from "../lib/draw.js";
import * as screen from "../lib/screen.js";
import { ownerCached } from "../sync/sync.js";
import { LEVELS, PASS, SECTIONS, KIND_EN, partName, flatten, sectionOf } from "../hsk/format.js";
import { grade, isRight, isAnswered } from "../hsk/grade.js";
import { paperList, cachedList, getPaper, getAssets, lastStatus } from "../hsk/papers.js";
import { openAccount } from "./account.js";
import { bestOf, lastOf, wrongOf, isMistake, mistakeKey, recordOne } from "../hsk/store.js";
import { drawQuestion, player, wait, qLabel, spokenLines, whyNoPapers } from "./hsk-q.js";
import { openMock, savedMock } from "./hsk-exam.js";

const DRILL_FILES = import.meta.glob("../data/hsk-drills/*.json");
let drills = null;
async function getDrills() {
  if (drills) return drills;
  const out = [];
  for (const load of Object.values(DRILL_FILES)) { try { const m = await load(); out.push(m.default || m); } catch {} }
  return (drills = out);
}
const go = (hash) => { location.hash = hash; };
const PARTS = { 3: ["L1", "L2", "L3", "L4", "R1", "R2", "R3", "W1", "W2"], 4: ["L1", "L2", "L3", "R1", "R2", "R3", "W1", "W2"] };
const KIND = { 3: { L1: "pick", L2: "judge", L3: "choice", L4: "choice", R1: "pick", R2: "pick", R3: "choice", W1: "order", W2: "hanzi" },
  4: { L1: "judge", L2: "choice", L3: "choice", R1: "pick", R2: "order3", R3: "choice", W1: "order", W2: "sentence" } };
// The word-bank parts are "pick" too, but they read as filling a gap.
const kindName = (lv, pid) => ((lv === 3 && pid === "R2") || (lv === 4 && pid === "R1") ? "Fill the gap" : KIND_EN[KIND[lv][pid]]);
const secCn = (pid) => SECTIONS.find((s) => s.id === sectionOf(pid))?.cn || "";

export function openHsk(host, a, b, c) {
  clearWriters();
  if (!a) return home(host);
  if (a === "mock" && b) return openMock(host, b, { done: () => location.replace(`#/hsk/result/${b}`), leave: () => go("#/hsk") });
  if (a === "result" && b) return resultPage(host, b);
  if (a === "practice" && b && c) return practicePart(host, +b, c);
  if (a === "mistakes") return b === "practice" ? practiseMistakes(host) : mistakesPage(host);
  return home(host);
}

/* ---------- Home ---------- */
async function home(host) {
  let status = "loading";
  const draw = (list) => {
    const saved = savedMock(), owner = ownerCached();
    host.innerHTML = `<div class="hk-home">
      <p class="note hk-intro">Real HSK past papers, sat like the real exam, plus practice by part. Every mistake goes to the 错题本 until you get it right twice on different days.</p>
      <a class="row hk-mrow" href="#/hsk/mistakes"><span class="seal" aria-hidden="true">错</span><span class="row-t"><b>Mistakes<span class="cn">错题本</span></b><span class="row-n" id="hkMcount">…</span></span><span class="chev" aria-hidden="true">${icon("next")}</span></a>
      ${[3, 4].map((lv) => {
        const papers = list.filter((p) => p.level === lv);
        return `<section class="hk-level"><h3>${LEVELS[lv].name} <span class="cn">${LEVELS[lv].cn}</span></h3>
        <span class="lbl">模拟考试 Mock exams</span>
        ${papers.length ? `<div class="hk-papers">${papers.map((p) => {
          const best = bestOf(p.id)?.best, going = saved?.paper === p.id;
          return `<div class="hk-paper"><a href="#/hsk/mock/${esc(p.id)}"><b>${esc(p.id)}</b><span class="muted">${going ? "In progress · continue" : best ? `Best ${best.total} / 300 · ${best.total >= PASS ? "合格 pass" : "not yet"}` : "Not taken"}</span></a>
            ${lastOf(p.id) ? `<a class="hk-res" href="#/hsk/result/${esc(p.id)}">Result</a>` : ""}</div>`;
        }).join("")}</div>` : `<p class="note hk-why">${whyNoPapers(status, owner)}</p>`}
        <span class="lbl">分项练习 Practice by part</span>
        <div class="hk-parts">${PARTS[lv].map((pid) => `<a class="hk-part" href="#/hsk/practice/${lv}/${pid}"><b>${secCn(pid)} ${partName(pid)}</b><span class="muted">${kindName(lv, pid)}</span></a>`).join("")}</div>
        </section>`;
      }).join("")}
    </div>`;
    countMistakes().then((n) => { const el = $("#hkMcount", host); if (el) el.textContent = n ? `${n} to put right` : "Nothing yet"; });
  };
  const fetchList = async () => {
    status = "loading"; draw(cachedList());
    const r = await paperList();
    status = r.list.length ? "ok" : lastStatus;
    if (host.isConnected) draw(r.list.length ? r.list : cachedList());
  };
  host.onclick = (e) => {
    if (e.target.closest("[data-signin]")) { e.preventDefault(); openAccount(); }
    else if (e.target.closest("[data-retry]")) fetchList();
  };
  screen.onLeave(() => { host.onclick = null; });
  const again = () => { if (host.isConnected && status !== "ok" && status !== "loading") fetchList(); };
  addEventListener("online", again);
  screen.onLeave(() => removeEventListener("online", again));
  await fetchList();
}

/* ---------- Result of the last sitting ---------- */
async function resultPage(host, id) {
  host.innerHTML = `<p class="note">Loading…</p>`;
  const paper = await getPaper(id), last = lastOf(id);
  if (!host.isConnected) return;
  if (!paper || !last) { host.innerHTML = `<div class="panel"><p class="note">No result for this paper on this device.</p><a class="btn" href="#/hsk">Back</a></div>`; return; }
  const g = grade(paper, last.answers), qs = flatten(paper), missed = qs.filter((q) => g.missed.includes(q.n));
  const assets = await getAssets(paper).catch(() => null);
  if (!host.isConnected) return;
  const date = new Date(last.at).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  host.innerHTML = `<div class="panel hk-result">
    <p class="lbl">${esc(paper.title || id)} · ${esc(date)}${last.timeUp ? " · time ran out" : ""}</p>
    <div class="hk-total"><b>${g.total}</b><span>/ 300</span><span class="hk-seal ${g.pass ? "ok" : ""}">${g.pass ? "合格 Pass" : "不合格 Not yet"}</span></div>
    <p class="note">Pass line ${PASS}. Each section is scored out of 100, as on the real exam (an estimate: the official marking weighs writing a little differently).</p>
    <ul class="xr-parts">${g.sections.map((s) => { const n = SECTIONS.find((x) => x.id === s.id); return `<li><span class="xr-pn">${esc(n.cn)} <span class="muted">${esc(n.en)}</span></span><span class="xr-pr">${s.right} / ${s.total}</span><b class="xr-ps">${s.score}</b><span class="xr-bar"><i style="width:${s.score}%"></i></span></li>`; }).join("")}</ul>
    <table class="ex-parts hk-ptable"><tbody>${paper.parts.map((p) => { const x = g.parts[p.id] || { right: 0, total: 0 }; return `<tr><td>${secCn(p.id)} ${partName(p.id)}</td><td class="muted">${kindName(paper.level, p.id)}</td><td class="num">${x.right} / ${x.total}</td></tr>`; }).join("")}</tbody></table>
    <div class="controls">${missed.length ? `<button class="btn primary" type="button" id="hkRedo">Practise the ${missed.length} mistakes</button>` : ""}<a class="btn" href="#/hsk/mock/${esc(id)}">Sit it again</a><a class="btn ghost" href="#/hsk">HSK</a></div>
    ${missed.length ? `<h3 class="hk-mh">错题 Mistakes</h3><ol class="hk-mlist" id="hkMiss"></ol>` : `<p>Everything right. 满分!</p>`}
  </div>`;
  const ol = $("#hkMiss", host);
  if (ol) missed.forEach((q) => ol.append(mistakeItem(paper, q, last.answers[q.n], assets)));
  $("#hkRedo", host)?.addEventListener("click", () => practice(host, missed.map((q) => ({ paper, q })), { title: `${paper.id} mistakes`, back: `#/hsk/result/${id}` }));
}

// One mistake, shown with its question, the answer given, the right answer, and (listening) the recording.
function mistakeItem(paper, q, given, assets, pl) {
  const li = document.createElement("li");
  li.className = "hk-mitem";
  li.innerHTML = `<div class="hk-mhead"><span class="lbl">${esc(paper.id)} · ${esc(qLabel(q))}</span>${q.sec === "listen" ? `<button class="btn ghost sm" type="button" data-play>${icon("speaker")} Play</button>` : ""}</div><div class="hk-mbody"></div>`;
  drawQuestion($(".hk-mbody", li), q, { value: given, assets, readonly: true });
  $("[data-play]", li)?.addEventListener("click", async () => {
    const p = (pl ||= player());
    p.stop();
    const url = assets?.clip(String(q.n));
    if (url) p.play(url); else p.playLines(spokenLines(q));
  });
  return li;
}

/* ---------- Mistakes list ---------- */
async function allQuestions() {
  const list = (await paperList()).list, out = [];
  for (const meta of list) { const p = await getPaper(meta.id); if (p) out.push(p); }
  return [...out, ...(await getDrills())];
}
async function openMistakes() {
  const out = [];
  for (const paper of await allQuestions()) for (const q of flatten(paper)) if (isMistake(mistakeKey(paper.id, q.n))) out.push({ paper, q });
  return out;
}
async function countMistakes() { try { return (await openMistakes()).length; } catch { return 0; } }

async function mistakesPage(host) {
  host.innerHTML = `<p class="note">Loading…</p>`;
  const items = await openMistakes();
  if (!host.isConnected) return;
  if (!items.length) { host.innerHTML = `<div class="panel"><h3>错题本 Mistakes</h3><p class="note">No mistakes waiting. Sit a mock exam or practise a part: every wrong answer comes here.</p><a class="btn" href="#/hsk">HSK</a></div>`; return; }
  host.innerHTML = `<div class="panel hk-mpage"><h3>错题本 Mistakes <span class="muted">${items.length}</span></h3>
    <p class="note">A question leaves this list when you get it right twice on different days.</p>
    <div class="controls"><a class="btn primary" href="#/hsk/mistakes/practice">Practise them</a></div>
    ${[3, 4].map((lv) => { const mine = items.filter((x) => x.paper.level === lv); return mine.length ? `<h3 class="hk-mh">${LEVELS[lv].name}</h3><ol class="hk-mlist" data-lv="${lv}"></ol>` : ""; }).join("")}
  </div>`;
  for (const lv of [3, 4]) {
    const ol = $(`[data-lv="${lv}"]`, host);
    if (!ol) continue;
    for (const { paper, q } of items.filter((x) => x.paper.level === lv)) {
      const assets = paper.drill ? null : await getAssets(paper).catch(() => null);
      if (!host.isConnected) return;
      ol.append(mistakeItem(paper, q, wrongOf(mistakeKey(paper.id, q.n)), assets));
    }
  }
}
async function practiseMistakes(host) {
  const items = await openMistakes();
  if (host.isConnected) practice(host, items, { title: "错题本 Mistakes", back: "#/hsk/mistakes" });
}

/* ---------- Practice ---------- */
// One part: the next real paper in turn (owner), then the drills; each time the part is opened the next set comes.
async function practicePart(host, level, pid) {
  host.innerHTML = `<p class="note">Loading…</p>`;
  const sets = (await allQuestions()).filter((p) => p.level === level && p.parts.some((x) => x.id === pid));
  if (!host.isConnected) return;
  if (!sets.length) { host.innerHTML = `<div class="panel"><p class="note">Nothing to practise for this part yet.</p><a class="btn" href="#/hsk">HSK</a></div>`; return; }
  const k = `xz-hsk-turn:${level}:${pid}`;
  let turn = 0;
  try { turn = +(localStorage.getItem(k) || 0); localStorage.setItem(k, String(turn + 1)); } catch {}
  const paper = sets[turn % sets.length];
  const items = flatten(paper).filter((q) => q.part === pid).map((q) => ({ paper, q }));
  practice(host, items, { title: `${LEVELS[level].name} · ${secCn(pid)} ${partName(pid)} · ${paper.drill ? "练习 drill" : paper.id}`, back: "#/hsk" });
}

// A practice round: one question at a time, the answer shown at once; every answer is kept (hk: keys).
function practice(host, items, { title, back }) {
  // A list of mistakes mixes parts and papers, so each question says where it is from.
  const mixed = new Set(items.map((it) => `${it.paper.id}:${it.q.part}`)).size > 1;
  const st = { i: 0, value: undefined, shown: false, right: 0, pl: null, token: 0, missed: [] };
  screen.onLeave(() => { st.token++; st.pl?.stop(); clearWriters(); });
  screen.onKey((e) => {
    if (e.key === "Enter") { const b = $("#hkPNext", host) || $("#hkPCheck", host); if (b && !b.disabled) { b.click(); return true; } }
    if (/^[1-6]$/.test(e.key)) { const b = $$("#hkPStage [data-v]", host)[+e.key - 1]; if (b && !b.disabled) { b.click(); return true; } }
    return false;
  });
  const instant = (q) => ["pick", "judge", "choice"].includes(q.kind);
  const play = async (q, assets) => {
    const t = ++st.token, p = (st.pl ||= player());
    p.stop();
    const url = assets?.clip(String(q.n));
    for (let r = 0; r < 2 && t === st.token; r++) {
      const ok = url ? await p.play(url) : await p.playLines(spokenLines(q));
      if (ok !== true) return;
      await wait(1200);
    }
  };
  const draw = async () => {
    clearWriters();
    if (st.i >= items.length) return end();
    const { paper, q } = items[st.i];
    const assets = paper.drill ? null : await getAssets(paper).catch(() => null);
    if (!host.isConnected) return;
    host.innerHTML = `<div class="panel focus hk-prac">
      <div class="q-head"><a class="q-x" href="${esc(back)}" aria-label="Leave" title="Leave">${icon("x")}</a>
        <div class="bar"><i style="width:${((st.i + 1) / items.length) * 100}%"></i></div><span class="progress">${st.i + 1} / ${items.length}</span></div>
      <span class="lbl">${esc(title)} · ${mixed ? `${esc(paper.drill ? "练习 drill" : paper.id)} · ${esc(qLabel(q))}` : `第${q.n}题`}</span>
      ${q.sec === "listen" ? `<button class="btn ghost sm" type="button" id="hkPPlay">${icon("speaker")} Play again</button>` : ""}
      <div class="ex-stage" id="hkPStage"></div>
      <div class="controls dock">${st.shown ? `<button class="btn primary" type="button" id="hkPNext">${st.i === items.length - 1 ? "Finish" : "Next"}</button>` : instant(q) || q.kind === "hanzi" ? "" : `<button class="btn primary" type="button" id="hkPCheck" ${isAnswered(q, st.value) ? "" : "disabled"}>Check</button>`}</div>
    </div>`;
    const reveal = () => {
      st.shown = true;
      if (q.kind !== "sentence") { const ok = recordOne(paper.id, q, st.value); if (ok) st.right++; else st.missed.push(items[st.i]); }
      draw();
    };
    const stage = $("#hkPStage", host);
    const answer = (v) => {
      st.value = v;
      if (instant(q) || q.kind === "hanzi") return reveal();
      const c = $("#hkPCheck", host);
      if (c) c.disabled = !isAnswered(q, v);
      if (q.kind === "order" || q.kind === "order3") drawQuestion(stage, q, { value: v, assets, onAnswer: answer }); // tiles redraw after each tap
    };
    drawQuestion(stage, q, { value: st.value, assets, reveal: st.shown, onAnswer: answer });
    if (st.shown && q.kind === "sentence") selfMark(stage, paper, q);
    $("#hkPCheck", host)?.addEventListener("click", reveal);
    $("#hkPNext", host)?.addEventListener("click", () => { st.i++; st.value = undefined; st.shown = false; draw(); });
    $("#hkPPlay", host)?.addEventListener("click", () => play(q, assets));
    if (q.sec === "listen" && !st.shown) play(q, assets);
  };
  // HSK 4 writing part 2: the learner marks the sentence against the models.
  const selfMark = (stage, paper, q) => {
    const box = document.createElement("div");
    box.className = "hk-verdict";
    box.innerHTML = `<p>Model: <span class="zh">${esc((q.model || []).join(" / "))}</span></p><p>Was yours right?</p>
      <div class="hk-ok"><button class="btn" type="button" data-ok="1">✓ Right</button><button class="btn" type="button" data-ok="0">✗ Wrong</button></div>`;
    $$(".hk-verdict", stage).forEach((x) => x.remove());
    stage.append(box);
    const nx = $("#hkPNext", host);
    if (nx) nx.disabled = true;
    $$("[data-ok]", box).forEach((b) => b.addEventListener("click", () => {
      const ok = b.dataset.ok === "1";
      recordOne(paper.id, q, { text: st.value?.text || "", ok });
      if (ok) st.right++; else st.missed.push(items[st.i]);
      box.innerHTML = `<p><b>${ok ? "对 Right" : "错 Wrong"}</b> · Model: <span class="zh">${esc((q.model || []).join(" / "))}</span></p>`;
      if (nx) nx.disabled = false;
    }));
  };
  const end = () => {
    st.pl?.stop();
    host.innerHTML = `<div class="panel ex-card"><div class="ex-no">完</div><h2 class="ex-title">${st.right} / ${items.length} right</h2>
      <p class="note">${st.missed.length ? "The ones you missed are in the 错题本." : "All right."}</p>
      <div class="controls">${st.missed.length ? `<button class="btn primary" type="button" id="hkPAgain">Again: the ${st.missed.length} missed</button>` : ""}<a class="btn" href="${esc(back)}">Done</a></div></div>`;
    $("#hkPAgain", host)?.addEventListener("click", () => practice(host, st.missed, { title, back }));
  };
  draw();
}
