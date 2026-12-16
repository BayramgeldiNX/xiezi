// 温习 Daily review: every book's words as Anki-style cards on the FSRS scheduler.
//   #/daily              today: counts, Study, the books
//   #/daily/study[/<b>]  study (all chosen books, or one book)
//   #/daily/stats        cards, forecast, true retention, leeches
//   #/daily/settings     limits, retention, card types, books
// Results go only to the review log (srs/store.js); lesson progress keys are never touched.
import { $, $$, esc } from "../lib/util.js";
import { tonePy } from "../lib/pinyin.js";
import { say, autoSay, sayBtns, stopSpeech } from "../lib/speech.js";
import { icon } from "../lib/icons.js";
import { BOOKS } from "../data/index.js";
import * as screen from "../lib/screen.js";
import * as srs from "../srs/store.js";
import { charLinks } from "./charsheet.js";
import { preview, delayLabel, newCard, AGAIN, HARD, GOOD, EASY, NEW } from "../srs/fsrs.js";
import { nextCard, counts, deckStats, TYPE_NAME, typeOf } from "../srs/deck.js";
import { cardIds, queueFor, seedKnown, wordInfo, bookOn, allWords } from "../srs/daily.js";

const body = () => $("#dailyBody");
const GRADES = [[AGAIN, "Again"], [HARD, "Hard"], [GOOD, "Good"], [EASY, "Easy"]];
// Two volumes can share a title (汉语口语速成 入门篇 and 入门篇 下): then the part tells them apart.
const label = (b) => (BOOKS.filter((x) => x.title === b.title).length > 1 ? `${b.title} ${b.part}` : b.title);
const bookName = (id) => { const b = BOOKS.find((x) => x.id === id); return b ? label(b) : id; };
const go = (h) => { location.hash = h; };

export function openDaily(sub, arg) {
  screen.leave();
  const added = seedKnown();
  if (sub === "study") return study(arg && BOOKS.some((b) => b.id === arg) ? arg : null);
  if (sub === "stats") return stats();
  if (sub === "settings") return settingsPage();
  overview(added);
}
export const dailyTitle = (sub) => (sub === "stats" ? "Daily · Stats" : sub === "settings" ? "Daily · Settings" : "Daily");

const countsHtml = (c, cur) => `<span class="dy-counts" aria-label="${c.fresh} new, ${c.learn} learning, ${c.review} to review">
  <span class="n fresh${cur === "new" ? " cur" : ""}">${c.fresh}</span><span class="n learn${cur === "learn" ? " cur" : ""}">${c.learn}</span><span class="n due${cur === "review" ? " cur" : ""}">${c.review}</span></span>`;

/* ---------- today ---------- */
function overview(added) {
  const { st, q } = queueFor();
  const c = counts(q);
  const set = srs.settings();
  const any = c.fresh + c.learn + c.review;
  const books = BOOKS.filter((b) => bookOn(set, b.id) && allWords().some((w) => w.book === b.id));
  const rows = books.map((b) => {
    const bc = counts(queueFor(b.id).q);
    return `<button class="row dy-book" type="button" data-book="${esc(b.id)}"><span class="row-t"><b>${esc(label(b))}</b>
      <span class="row-n">${countsHtml(bc)}</span></span><span class="chev" aria-hidden="true">${icon("next")}</span></button>`;
  }).join("");
  const done = st.today.answers;
  body().innerHTML = `<div class="dy-today">
      <div class="dy-big">
        <div><b class="fresh">${c.fresh}</b><span>New</span></div>
        <div><b class="learn">${c.learn}</b><span>Learning</span></div>
        <div><b class="due">${c.review}</b><span>To review</span></div>
      </div>
      ${any ? `<button class="btn primary big" type="button" id="dyStudy">Study now</button>` : `<p class="dy-note">All done for today. New cards and reviews come back tomorrow.</p>`}
      <p class="dy-note">${done ? `${done} answer${done === 1 ? "" : "s"} today · ` : ""}${added ? `${added} card${added === 1 ? "" : "s"} you already know from lessons joined as reviews` : "Cards follow FSRS, the scheduler Anki uses"}</p>
    </div>
    <h3 class="dy-h">Books</h3>
    <nav class="hub dy-books">${rows || `<p class="dy-note">No books chosen. Pick some in Settings.</p>`}</nav>
    <div class="controls dy-links"><a class="btn ghost" href="#/daily/stats">Stats</a><a class="btn ghost" href="#/daily/settings">Settings</a></div>`;
  $("#dyStudy")?.addEventListener("click", () => go("#/daily/study"));
  $$("[data-book]", body()).forEach((b) => b.addEventListener("click", () => go(`#/daily/study/${b.dataset.book}`)));
}

/* ---------- study ---------- */
function study(book) {
  const s = { book, n: 0, id: null, kind: null, shown: false, waitTimer: 0 };
  screen.onLeave(() => { clearTimeout(s.waitTimer); stopSpeech(); });
  screen.onKey((e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) { if ((e.ctrlKey || e.metaKey) && e.key === "z") { doUndo(s); return true; } return false; }
    if (!s.id) return false;
    if (e.key === "z" || e.key === "Z") { doUndo(s); return true; }
    if (e.key === "r" || e.key === "R") { say(wordInfo(s.id).w); return true; }
    if (!s.shown) { if (e.key === " " || e.key === "Enter") { reveal(s); return true; } return false; }
    if (["1", "2", "3", "4"].includes(e.key)) { grade(s, +e.key); return true; }
    if (e.key === " " || e.key === "Enter") { grade(s, GOOD); return true; }
    return false;
  });
  next(s);
}

function next(s) {
  clearTimeout(s.waitTimer);
  const now = Date.now();
  const { st, q } = queueFor(s.book, now);
  const pick = nextCard(st, q, s.n, now);
  if (!pick || !pick.id) return finished(s, q, pick?.wait);
  Object.assign(s, { id: pick.id, kind: pick.kind, shown: false, at: 0, q, card: st.cards.get(pick.id) || newCard() });
  draw(s);
}

function front(type, w) {
  if (type === "l") return `<button class="dy-listen" type="button" id="dyPlay" aria-label="Play the word">${icon("speaker")}</button><p class="dy-ask">What do you hear?</p>`;
  if (type === "c") return `<div class="dy-en">${esc(w.en)}</div><p class="dy-ask">Say or write it in 汉字</p>`;
  return `<div class="dy-hz">${esc(w.w)}</div>`;
}
function back(w) {
  const ex = w.ex ? `<div class="dy-ex"><span class="hz">${esc(w.ex.hz)}</span><span class="py">${tonePy(w.ex.py)}</span><span class="en">${esc(w.ex.en)}</span></div>` : "";
  return `<div class="dy-back"><div class="hz">${charLinks(w.w)}</div><div class="py">${tonePy(w.py)}</div><div class="en">${esc(w.en)}</div>
    <div class="dy-say">${sayBtns(w.w, w.py, true)}</div>${ex}</div>`;
}

function draw(s) {
  const w = wordInfo(s.id), type = typeOf(s.id);
  const c = counts(s.q);
  const now = s.at || Date.now();
  const p = s.shown ? preview(s.card, now, s.id + now, { retention: srs.settings().retention }) : null;
  const lesson = w.lesson ? `${bookName(w.book)} · L${w.lesson.split("/").pop()}` : bookName(w.book);
  body().innerHTML = `<div class="dy-study">
    <div class="dy-top">${countsHtml(c, s.kind)}<span class="dy-tag">${TYPE_NAME[type]}${s.card?.state === NEW ? " · new" : ""} · ${esc(lesson)}</span></div>
    <div class="dy-card${s.shown ? " open" : ""}" id="dyCard">${s.shown && type === "r" ? back(w) : front(type, w) + (s.shown ? `<hr>${back(w)}` : "")}</div>
    <div class="dy-bar">${s.shown
      ? GRADES.map(([g, name]) => `<button class="dy-g g${g}" type="button" data-g="${g}"><small>${delayLabel(p[g], now)}</small>${name}<kbd>${g}</kbd></button>`).join("")
      : `<button class="btn primary big dy-show" type="button" id="dyShow">Show answer<kbd>Space</kbd></button>`}</div>
    <div class="controls dy-tools">
      <button class="btn ghost" type="button" id="dyUndo"${srs.canUndo() ? "" : " disabled"}>Undo</button>
      <button class="btn ghost" type="button" id="dySusp" title="Stop showing this card (Stats lists it)">Suspend</button>
      <button class="btn ghost" type="button" id="dyDone">Finish</button>
    </div></div>`;
  $("#dyShow")?.addEventListener("click", () => reveal(s));
  $("#dyCard").addEventListener("click", (e) => { if (!s.shown && !e.target.closest("button")) reveal(s); });
  $("#dyPlay")?.addEventListener("click", () => say(w.w));
  $$("[data-g]", body()).forEach((b) => b.addEventListener("click", () => grade(s, +b.dataset.g)));
  $("#dyUndo").addEventListener("click", () => doUndo(s));
  $("#dySusp").addEventListener("click", () => { srs.add([s.id, Date.now(), "S"]); next(s); });
  $("#dyDone").addEventListener("click", () => go("#/daily"));
  if (!s.shown && type === "l") say(w.w);
  if (s.shown && type !== "l") autoSay(w.w);
}

function reveal(s) { s.shown = true; s.at = Date.now(); draw(s); $(".dy-g.g3")?.focus({ preventScroll: true }); }

function grade(s, g) {
  if (!s.shown) return;
  srs.add([s.id, s.at, g, srs.settings().retention]); // the time the buttons were worked out for, so the fuzz is what they showed
  s.n++;
  next(s);
}

function doUndo(s) {
  const e = srs.undo();
  if (!e) return;
  const now = Date.now();
  const { st, q } = queueFor(s.book, now);
  Object.assign(s, { id: e[0], kind: "review", shown: false, at: 0, q, card: st.cards.get(e[0]) || newCard() });
  if (typeof e[2] === "number") s.n = Math.max(0, s.n - 1);
  draw(s);
}

function finished(s, q, wait) {
  const left = q.learn.length;
  body().innerHTML = `<div class="panel dy-fin">
    <div class="score">完成了</div>
    <p>${wait ? `Finished for now. ${left} learning card${left === 1 ? "" : "s"} come back in ${Math.max(1, Math.round(wait / 6e4))} min.` : "All done for today."}</p>
    <div class="controls">${srs.canUndo() ? `<button class="btn ghost" type="button" id="dyUndo">Undo</button>` : ""}<a class="btn primary big" href="#/daily">Back to Daily</a></div></div>`;
  $("#dyUndo")?.addEventListener("click", () => doUndo(s));
  if (wait) s.waitTimer = setTimeout(() => next(s), Math.min(wait + 500, 2 ** 31 - 1));
}

/* ---------- stats ---------- */
function stats() {
  const st = srs.state();
  const ids = cardIds();
  const d = deckStats(st, ids);
  const max = Math.max(1, ...d.forecast);
  const bars = d.forecast.map((n, i) => `<span class="dy-col" title="${i === 0 ? "Today" : `In ${i} day${i === 1 ? "" : "s"}`}: ${n}"><i style="height:${(n / max) * 100}%"></i></span>`).join("");
  const leeches = d.leeches.map((id) => {
    const w = wordInfo(id), c = st.cards.get(id);
    return w ? `<li><span class="hz">${esc(w.w)}</span> <span class="muted">${esc(w.en)} · ${TYPE_NAME[typeOf(id)]} · forgotten ${c.lapses}×</span>${c.susp ? ` <button class="btn ghost" type="button" data-un="${esc(id)}">Unsuspend</button>` : ""}</li>` : "";
  }).join("");
  const susp = ids.filter((id) => st.cards.get(id)?.susp && !st.cards.get(id)?.leech);
  body().innerHTML = `<div class="dy-stats">
    <div class="dy-big">
      <div><b>${d.retention == null ? "–" : Math.round(d.retention * 100) + "%"}</b><span>True retention, 30 days (${d.reviews30} reviews)</span></div>
      <div><b>${st.today.answers}</b><span>Answers today</span></div>
    </div>
    <h3 class="dy-h">Cards</h3>
    <ul class="dy-list"><li><b class="fresh">${d.fresh}</b> new</li><li><b class="learn">${d.learning}</b> learning</li><li><b class="due">${d.young}</b> young (under 21 days)</li><li><b>${d.mature}</b> mature</li><li><b>${d.suspended}</b> suspended</li></ul>
    <h3 class="dy-h">Due in the next 30 days</h3>
    <div class="dy-chart" role="img" aria-label="Reviews due per day for 30 days">${bars}</div>
    <div class="dy-axis"><span>Today</span><span>+15</span><span>+29</span></div>
    ${leeches ? `<h3 class="dy-h">Leeches (forgotten often)</h3><ul class="dy-leech">${leeches}</ul>` : ""}
    ${susp.length ? `<h3 class="dy-h">Suspended</h3><ul class="dy-leech">${susp.map((id) => `<li><span class="hz">${esc(wordInfo(id)?.w || "")}</span> <span class="muted">${TYPE_NAME[typeOf(id)]}</span> <button class="btn ghost" type="button" data-un="${esc(id)}">Unsuspend</button></li>`).join("")}</ul>` : ""}
  </div>`;
  $$("[data-un]", body()).forEach((b) => b.addEventListener("click", () => { srs.add([b.dataset.un, Date.now(), "U"]); stats(); }));
}

/* ---------- settings ---------- */
function settingsPage() {
  const set = srs.settings();
  const seg = (name, items) => `<div class="seg" role="group" aria-label="${name}">${items}</div>`;
  const books = BOOKS.filter((b) => allWords().some((w) => w.book === b.id));
  body().innerHTML = `<div class="dy-set">
    <label class="dy-field"><span>New cards a day</span><input type="number" inputmode="numeric" min="0" max="999" id="dyNew" value="${set.newPerDay}"></label>
    <label class="dy-field"><span>Most reviews a day</span><input type="number" inputmode="numeric" min="0" max="9999" id="dyMax" value="${set.maxReviews}"></label>
    <label class="dy-field"><span>Desired retention <b id="dyRetV">${Math.round(set.retention * 100)}%</b></span>
      <input type="range" min="70" max="97" step="1" id="dyRet" value="${Math.round(set.retention * 100)}">
      <small>How sure you want to be to remember a card when it comes back. Higher means more reviews; 90% is Anki's default.</small></label>
    <div class="dy-field"><span>Cards for each word</span>${seg("Card types", Object.entries(TYPE_NAME).map(([t, n]) => `<button type="button" data-type="${t}" aria-pressed="${!!set.types?.[t]}">${n}</button>`).join(""))}
      <small>Recognise: 汉字 → sound and meaning. Listen: hear it → meaning. Recall: meaning → 汉字.</small></div>
    <div class="dy-field"><span>Books</span>${seg("Books", books.map((b) => `<button type="button" data-bk="${esc(b.id)}" aria-pressed="${bookOn(set, b.id)}">${esc(label(b))}</button>`).join(""))}</div>
    <p class="dy-note">The day starts at 4 AM. Learning steps 1 and 10 minutes, relearning 10 minutes. Changes apply to the next answers; cards keep the schedule they have.</p>
  </div>`;
  const num = (el, key, max) => el.addEventListener("change", () => {
    const v = Math.max(0, Math.min(max, Math.round(+el.value || 0)));
    el.value = v;
    srs.setSettings({ [key]: v });
  });
  num($("#dyNew"), "newPerDay", 999);
  num($("#dyMax"), "maxReviews", 9999);
  $("#dyRet").addEventListener("input", (e) => { $("#dyRetV").textContent = e.target.value + "%"; });
  $("#dyRet").addEventListener("change", (e) => srs.setSettings({ retention: +e.target.value / 100 }));
  $$("[data-type]", body()).forEach((b) => b.addEventListener("click", () => {
    const types = { ...srs.settings().types, [b.dataset.type]: b.getAttribute("aria-pressed") !== "true" };
    if (!Object.values(types).some(Boolean)) return;
    srs.setSettings({ types });
    b.setAttribute("aria-pressed", types[b.dataset.type]);
    seedKnown();
  }));
  $$("[data-bk]", body()).forEach((b) => b.addEventListener("click", () => {
    const on = b.getAttribute("aria-pressed") !== "true";
    srs.setSettings({ books: { ...srs.settings().books, [b.dataset.bk]: on } });
    b.setAttribute("aria-pressed", on);
    seedKnown();
  }));
}
