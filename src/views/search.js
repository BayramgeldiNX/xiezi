// Search every word of every book: 汉字, pinyin or English. Below them, words that are not in the books:
// 1000 common words to browse by level (data/common-words.json), and CC-CEDICT for Chinese queries.
import { $, $$, esc } from "../lib/util.js";
import { tonePy } from "../lib/pinyin.js";
import { sayBtns } from "../lib/speech.js";
import { searchDict } from "../lib/dict.js";
import * as nb from "../notebook/store.js";
import { matchesWord } from "../lib/search.js";
import { LESSONS, bookOf, wordsOf } from "../data/index.js";
import * as progress from "../progress/store.js";
import { charLinks } from "./charsheet.js";
import { commonWords, wordHref, LEVELS } from "./dictword.js";

const MAX = 50, PAGE = 60;
// The last search and where the list was scrolled, so coming back from a word restores it.
let last = { q: "", y: 0, lv: 4, shown: PAGE };
const hasHan = (q) => /[㐀-鿿豈-﫿]/.test(q);

// A word that is not in the books: the word opens its page (stroke order, Write it).
const otherRow = (w, saveBtn) => `<tr>
  <td class="hz"><a class="dw-link" href="${wordHref(w.w)}">${esc(w.w)}</a></td>
  <td><span class="py">${tonePy(w.py)}</span><br><span class="en">${esc(w.en.split("; ").slice(0, 3).join("; "))}</span>${w.lv ? `<br><small class="muted">${LEVELS[w.lv]}</small>` : ""}</td>
  <td style="text-align:right;white-space:nowrap">${sayBtns(w.w, w.py, true)}<br><a class="btn" href="${wordHref(w.w)}">Write</a>${saveBtn ? " " + saveBtn(w) : ""}</td></tr>`;

export function openSearch() {
  const all = wordsOf(LESSONS);
  $("#searchBody").innerHTML = `<div class="panel">
    <input class="search" id="searchInput" type="search" placeholder="Search 汉字, pinyin or English" autocomplete="off">
    <table class="word-table"><tbody id="searchRows"></tbody></table>
    <div id="searchMore"></div>
  </div>`;
  const rows = $("#searchRows"), more = $("#searchMore");
  let seq = 0;
  // Chinese queries also search the whole dictionary (CC-CEDICT), for words that are not in your books.
  const renderMore = async (q) => {
    const token = ++seq;
    const list = await commonWords();
    if (token !== seq) return;
    // Nothing typed: browse the common words (HSK 3–5, not in your books) by level.
    if (!q.trim()) {
      const lv = list.filter((w) => w.lv === last.lv);
      more.innerHTML = `<h3 class="lbl" style="margin:20px 0 6px">Common words · not in your books</h3>
        <div class="seg dw-levels" role="tablist">${Object.entries(LEVELS).map(([k, name]) => `<button type="button" role="tab" class="btn${+k === last.lv ? " primary" : " ghost"}" data-lv="${k}" aria-selected="${+k === last.lv}">${name} · ${list.filter((w) => w.lv === +k).length}</button>`).join(" ")}</div>
        <table class="word-table"><tbody>${lv.slice(0, last.shown).map((w) => otherRow(w)).join("")}</tbody></table>
        ${lv.length > last.shown ? `<div class="controls"><button class="btn ghost" type="button" id="dwMore">Show more (${lv.length - last.shown} left)</button></div>` : ""}`;
      return;
    }
    const inBooks = new Set(all.map((w) => w.w));
    const mine = list.filter((w) => !inBooks.has(w.w) && matchesWord(w, q)).slice(0, MAX);
    const seen = new Set(mine.map((w) => w.w));
    const found = hasHan(q) ? await searchDict(q, (w) => inBooks.has(w) || seen.has(w)) : [];
    if (token !== seq) return;
    const rowsAll = [...mine, ...found];
    more.innerHTML = rowsAll.length ? `<h3 class="lbl" style="margin:16px 0 4px">Not in your books</h3><table class="word-table"><tbody>${rowsAll.map((w) => otherRow(w, saveBtn)).join("")}</tbody></table>` : "";
  };
  const saveBtn = (w) => (nb.getWord(w.w) && !nb.getWord(w.w).deleted ? `<span class="muted">In Notebook</span>`
    : `<button class="btn" type="button" data-save="${esc(w.w)}" data-py="${esc(w.py)}" data-en="${esc(w.en)}">Save to Notebook</button>`);
  more.addEventListener("click", (e) => {
    if (e.target.closest("a[href^='#/search/']")) { last.y = scrollY; return; }
    const lvBtn = e.target.closest("[data-lv]");
    if (lvBtn) { last.lv = +lvBtn.dataset.lv; last.shown = PAGE; renderMore(""); return; }
    if (e.target.closest("#dwMore")) { last.shown += PAGE * 2; renderMore(""); return; }
    const b = e.target.closest("[data-save]");
    if (!b) return;
    nb.addWord(b.dataset.save, { py: b.dataset.py, en: b.dataset.en });
    b.replaceWith(Object.assign(document.createElement("span"), { className: "muted", textContent: "Saved to Notebook" }));
  });
  const render = (q = "") => {
    renderMore(q);
    if (!q.trim()) { rows.innerHTML = `<tr><td class="muted">Search all ${all.length} words</td></tr>`; return; }
    const list = all.filter((w) => matchesWord(w, q));
    rows.innerHTML = list.slice(0, MAX).map((w) => {
      const L = LESSONS.find((l) => l.id === w.lesson);
      return `<tr><td class="hz">${charLinks(w.w)}</td>
        <td><span class="py">${tonePy(w.py)}</span><br><span class="en">${esc(w.en)}</span><br><small class="muted">${esc(bookOf(L).title)} · ${esc(L.cn)}</small></td>
        <td style="text-align:right;white-space:nowrap">${sayBtns(w.w, w.py, true)}<br><button class="btn" type="button" data-practice="${esc(w.w)}">Practice</button></td></tr>`;
    }).join("") + (list.length > MAX ? `<tr><td class="muted" colspan="3">Showing the first ${MAX} of ${list.length}. Type more to narrow it down.</td></tr>` : "")
      || `<tr><td class="muted">No words match.</td></tr>`;
  };
  $("#searchInput").addEventListener("input", (e) => { Object.assign(last, { q: e.target.value, y: 0 }); render(e.target.value); });
  // Same as "Practice writing" in the character sheet: open the word in its lesson.
  rows.addEventListener("click", (e) => {
    const b = e.target.closest("[data-practice]");
    if (!b) return;
    last.y = scrollY;
    const w = all.find((x) => x.w === b.dataset.practice), L = LESSONS.find((l) => l.id === w.lesson);
    progress.place.set({ lid: L.id, word: L.words.findIndex((x) => x.w === w.w), tab: "write" });
    location.hash = `#/lesson/${L.id}/write?${Date.now()}`;
  });
  $("#searchInput").value = last.q;
  render(last.q);
  // The common-words list arrives a moment later; scroll back once it is there.
  if (last.y) { const y = last.y; scrollTo(0, y); commonWords().then(() => requestAnimationFrame(() => scrollTo(0, y))); }
  if (!last.q) $("#searchInput").focus({ preventScroll: true }); // ready to type as soon as the page opens
}
