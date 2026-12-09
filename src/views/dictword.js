// A dictionary word page at #/search/<word>: any word, with sound, meaning, its stroke order played
// character by character, and "Write it" to practise it on the 田字格. Common words (data/common-words.json:
// 1000 HSK 3–5 words that are not in the books) also get Previous / Next through that list.
import { $, $$, esc, css } from "../lib/util.js";
import { tonePy, syllables } from "../lib/pinyin.js";
import { sayBtns } from "../lib/speech.js";
import { icon } from "../lib/icons.js";
import { lookup } from "../lib/dict.js";
import { gridSVG, makeWriter, trackWriter, clearWriters } from "../lib/draw.js";
import { LESSONS, bookOf, wordsOf, ensureChars, STROKE_DATA } from "../data/index.js";
import * as nb from "../notebook/store.js";
import * as screen from "../lib/screen.js";
import { charLinks } from "./charsheet.js";

const isHan = (c) => /\p{Script=Han}/u.test(c);
export const LEVELS = { 4: "HSK 3–4", 5: "HSK 5" };

// [w, py, en, level] in list order (HSK 3–4 first). Loaded once, as its own chunk.
let common = null;
export function commonWords() {
  common ||= import("../data/common-words.json").then((m) => m.default.map(([w, py, en, lv]) => ({ w, py, en, lv })));
  return common;
}

export const wordHref = (w) => `#/search/${encodeURIComponent(w)}`;

export async function openDictWord(w) {
  const host = $("#searchBody");
  const list = await commonWords();
  const i = list.findIndex((x) => x.w === w);
  let e = list[i];
  const book = wordsOf(LESSONS).find((x) => x.w === w);
  if (!e && book) e = { w, py: book.py, en: book.en };
  if (!e) {
    host.innerHTML = `<div class="panel"><p class="muted">Loading…</p></div>`;
    const hit = (await lookup(w))[0];
    e = { w, py: hit?.py || "", en: hit?.en || "" };
  }
  if (location.hash !== wordHref(w)) return; // left while loading
  const chars = [...w].filter(isHan);
  const sy = (e.py || "").split(/\s+/).filter(Boolean).flatMap((s) => syllables(s).map((x) => x[0]));
  const charPy = sy.length === chars.length ? sy : [];
  const L = book && LESSONS.find((l) => l.id === book.lesson);
  const prev = i > 0 ? list[i - 1] : null, next = i >= 0 && i < list.length - 1 ? list[i + 1] : null;
  const saved = nb.getWord(w) && !nb.getWord(w).deleted;

  host.innerHTML = `<div class="panel nb-word">
      <div class="nb-head"><span class="nb-hz">${esc(w)}</span>${sayBtns(w, e.py || w)}</div>
      <p class="py nb-py">${e.py ? tonePy(esc(e.py)) : ""}</p>
      <p class="nb-en">${e.en ? esc(e.en) : `<span class="muted">No meaning found</span>`}</p>
      <p class="note">${L ? `In <a class="tap-link" href="#/lesson/${esc(L.id)}/write">${esc(bookOf(L).title)} · ${esc(L.cn)}</a>`
        : i >= 0 ? `Common word · ${LEVELS[e.lv]} · ${i + 1} of ${list.length}` : "Not in your books"}</p>
      <div class="controls" id="dwSave">${saved ? `<a class="btn ghost" href="#/notebook/${encodeURIComponent(w)}">In Notebook</a>`
        : `<button class="btn ghost" type="button" id="dwSaveBtn">Save to Notebook</button>`}</div>
    </div>
    <div class="panel">
      <span class="lbl">How it's written</span>
      <div class="dict-boxes dw-boxes">${chars.map((c, k) => `<div class="dw-char"><div class="box">${gridSVG()}<div class="hw"></div></div>
        <span class="py">${tonePy(esc(charPy[k] || ""))}</span></div>`).join("")}</div>
      <div class="status" id="dwStatus" aria-live="polite"></div>
      <div class="controls">
        <button class="btn" type="button" id="dwPlay">${icon("replay")} Replay</button>
        <button class="btn primary" type="button" id="dwWrite">Write it</button>
      </div>
      <p class="note">Characters: ${charLinks(w)} <span class="muted">· tap one for its card</span></p>
    </div>
    ${i >= 0 ? `<div class="controls dw-nav">
      ${prev ? `<a class="btn ghost" href="${wordHref(prev.w)}" id="dwPrev">‹ ${esc(prev.w)}</a>` : "<span></span>"}
      ${next ? `<a class="btn ghost" href="${wordHref(next.w)}" id="dwNext">${esc(next.w)} ›</a>` : ""}
    </div>` : ""}`;
  scrollTo(0, 0);

  $("#dwSaveBtn")?.addEventListener("click", () => {
    nb.addWord(w, { py: e.py, en: e.en });
    $("#dwSave").innerHTML = `<a class="btn ghost" href="#/notebook/${encodeURIComponent(w)}">In Notebook</a>`;
  });

  const status = $("#dwStatus");
  await ensureChars(chars);
  if (location.hash !== wordHref(w)) return;
  const boxes = $$(".dw-boxes .hw", host);
  const ok = chars.map((c) => !!STROKE_DATA[c]);
  const ws = boxes.map((b, k) => (ok[k] ? trackWriter(makeWriter(b, chars[k], Math.round(b.getBoundingClientRect().width) || 140, { showCharacter: false })) : null));
  boxes.forEach((b, k) => { if (!ok[k]) b.innerHTML = `<span class="dw-font">${chars[k]}</span>`; });
  if (!ws.some(Boolean)) { status.textContent = "No stroke order for this word."; $("#dwPlay").hidden = $("#dwWrite").hidden = true; return; }

  let run = 0; // a newer Replay or Write stops the older one
  const play = () => {
    const me = ++run;
    status.textContent = "";
    ws.forEach((x) => { if (x) { x.cancelQuiz(); x.hideCharacter(); x.showOutline(); } });
    const step = (k) => {
      if (me !== run || k >= ws.length) return;
      if (!ws[k]) return step(k + 1);
      ws[k].animateCharacter({ onComplete: () => setTimeout(() => step(k + 1), 250) });
    };
    step(0);
  };
  const write = () => {
    ++run;
    let done = 0, misses = 0;
    const n = ws.filter(Boolean).length;
    status.textContent = chars.length > 1 ? "Write each character, stroke by stroke." : "Write it, stroke by stroke.";
    ws.forEach((x) => {
      if (!x) return;
      x.cancelQuiz(); x.hideCharacter(); x.showOutline();
      x.quiz({
        highlightColor: css("--jade"), showHintAfterMisses: 3, highlightOnComplete: true,
        onMistake: () => { misses++; },
        onComplete: () => { if (++done === n) status.textContent = misses ? `很好! Done with ${misses} mistake${misses > 1 ? "s" : ""}.` : "太好了! Perfect!"; },
      });
    });
    $("#dwWrite").textContent = "Write again";
  };
  $("#dwPlay").addEventListener("click", play);
  $("#dwWrite").addEventListener("click", write);
  // ← → step through the common words (PC).
  screen.onKey((ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey || /INPUT|TEXTAREA/.test(document.activeElement?.tagName)) return false;
    const to = ev.key === "ArrowLeft" ? prev : ev.key === "ArrowRight" ? next : null;
    if (!to) return false;
    location.hash = wordHref(to.w);
    return true;
  });
  screen.onLeave(() => { run++; clearWriters(); });
  play();
}
