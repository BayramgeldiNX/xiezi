// 读 Reading: read texts (tap any word for its meaning), answer questions, build sentences,
// and say how a word is read. `ui` comes from practice.js: { body, backBtn, wireBack, choiceQuiz }.
import { $, $$, esc, shuffle, store } from "../lib/util.js";
import { tonePy, toneVariants } from "../lib/pinyin.js";
import { say, sayBtns, stopSpeech, stopCount } from "../lib/speech.js";
import { sfx } from "../lib/sfx.js";
import { icon } from "../lib/icons.js";
import { pyOf } from "../lib/qpinyin.js";
import { makeSegmenter } from "../lib/segment.js";
import { DICT } from "../data/index.js";
import * as progress from "../progress/store.js";
import { charLinks } from "./charsheet.js";
import { animate } from "../lib/motion.js";
import { keyOf } from "../lib/explain-key.js";
import { toneSyllables } from "../lib/typing-check.js";
import { pickRound } from "../lib/round.js";
import { runRound } from "./quiz-round.js";
import { buildable } from "../progress/lesson-exercises.js";

const segment = makeSegmenter(DICT);

/* ---------- Tap a word: meaning bar ---------- */
function showGloss(t) {
  const g = $("#gloss");
  g.getAnimations().forEach((a) => a.cancel()); // a fade-out in progress must not close the bar
  const info = DICT[t];
  g.innerHTML = `<span class="g-hz">${charLinks(t)}</span>
    <span class="g-txt">${info ? `<span class="py">${tonePy(info.py)}</span><span class="muted">${esc(info.en)}</span>` : `<span class="muted">No meaning saved yet</span>`}</span>
    ${sayBtns(t, info?.py || t, true)}
    <button class="sheet-close" type="button" id="glossClose" aria-label="Close">${icon("x")}</button>`;
  g.hidden = false;
  $("#glossClose").addEventListener("click", fadeGloss);
  say(t);
}
// The close button fades the bar out, then hides it. hideGloss stays instant for page and tab changes.
function fadeGloss() {
  const g = $("#gloss");
  const a = animate(g, [{ opacity: 1, transform: "translateX(-50%)" }, { opacity: 0, transform: "translate(-50%, 8px)" }], { duration: 150 });
  if (!a) return hideGloss();
  a.onfinish = hideGloss; // a cancelled animation never gets here
}
export const hideGloss = () => { const g = $("#gloss"); if (g) g.hidden = true; };

const tokensHtml = (hz) => segment(hz).map((s) => (s.word ? `<button type="button" class="tok" data-t="${s.t}">${s.t}</button>` : `<span>${esc(s.t)}</span>`)).join("");

/* ---------- Texts: list ---------- */
export function textList(ui, readings, note = "") {
  if (!readings.length) {
    ui.body().innerHTML = `<div class="panel"><p>No reading texts in these lessons yet.</p>${note}${ui.backBtn()}</div>`;
    return ui.wireBack(ui.body());
  }
  ui.body().innerHTML = `<div class="panel">
    <span class="lbl">课文 · Texts</span>
    <p>Tap a text to read it. Inside, tap any word for its meaning.</p>${note}
    <div class="rv-list" style="display:grid;gap:8px;width:100%">${readings.map((r, i) => {
      const done = progress.get("r:" + r.key);
      return `<button class="rd-item" type="button" data-i="${i}">
        <span class="rd-item-hz">${r.title}</span>
        <span class="rd-item-txt"><span class="py">${tonePy(r.py)}</span><span class="muted">${esc(r.en)} · ${r.lines.length} lines${r.source === "book" ? " · from the book" : ""}</span></span>
        ${done?.n ? `<span class="badge ok">${done.ok}/${done.n} read</span>` : ""}
      </button>`;
    }).join("")}</div>
    ${ui.backBtn()}
  </div>`;
  ui.wireBack(ui.body());
  $$("[data-i]", ui.body()).forEach((b) => b.addEventListener("click", () => reader(ui, readings[+b.dataset.i], () => textList(ui, readings, note))));
}

/* ---------- Texts: reader ---------- */
function reader(ui, r, back) {
  stopSpeech();
  const prefs = store.get("xz-reader", { py: true, en: false });
  let playing = 0; // token: changes when playback should stop
  ui.body().innerHTML = `<div class="panel rd ${prefs.py ? "" : "hide-py"} ${prefs.en ? "" : "hide-en"}">
    <span class="lbl">课文 · ${esc(r.en)}${r.source === "practice" ? " · practice text" : ""}</span>
    <h3 class="rd-title">${r.title} <span class="py">${tonePy(r.py)}</span></h3>
    <div class="controls">
      <button class="btn primary" type="button" id="rdPlay">${icon("play")} Listen to all</button>
      <button class="btn" type="button" id="rdStop" hidden>${icon("stop")} Stop</button>
      <div class="seg" role="group" aria-label="Show">
        <button type="button" data-pref="py" aria-pressed="${prefs.py}">Pinyin</button>
        <button type="button" data-pref="en" aria-pressed="${prefs.en}">English</button>
      </div>
    </div>
    <ol class="rd-lines">${r.lines.map((l, i) => `<li class="rd-line" data-i="${i}">
      <span class="who">${l.who || ""}</span>
      <div class="rd-text">
        <p class="rd-hz">${tokensHtml(l.hz)}</p>
        <p class="rd-py">${tonePy(l.py)}</p>
        <p class="rd-en">${esc(l.en)}</p>
      </div>
      <button class="say sm" type="button" data-line="${i}" aria-label="Play line ${i + 1}">${icon("speaker")}</button>
    </li>`).join("")}</ol>
    <p class="note">Tap a word to see what it means. Tap the speaker to hear a line.</p>
    <div class="controls">
      ${r.questions?.length ? `<button class="btn primary big" type="button" id="rdQuiz">Answer ${r.questions.length} questions</button>` : ""}
      <button class="btn big" type="button" id="rdBack">All texts</button>
    </div>
  </div>`;
  const root = ui.body();
  const mark = (i) => $$(".rd-line", root).forEach((li) => li.classList.toggle("playing", +li.dataset.i === i));
  const idle = () => { mark(-1); $("#rdPlay").hidden = false; $("#rdStop").hidden = true; };
  const stop = () => { playing++; stopSpeech(); idle(); };
  $$(".tok", root).forEach((b) => b.addEventListener("click", () => { stop(); showGloss(b.dataset.t); }));
  $$("[data-line]", root).forEach((b) => b.addEventListener("click", async (e) => {
    e.stopPropagation();
    stop();
    const i = +b.dataset.line, token = playing;
    mark(i);
    await say(r.lines[i].hz);
    if (token === playing) mark(-1);
  }));
  // The [data-line] buttons also carry no data-say, so the global sound handler leaves them alone.
  $$("[data-pref]", root).forEach((b) => b.addEventListener("click", () => {
    prefs[b.dataset.pref] = !prefs[b.dataset.pref];
    store.set("xz-reader", prefs);
    b.setAttribute("aria-pressed", prefs[b.dataset.pref]);
    $(".rd", root).classList.toggle("hide-py", !prefs.py);
    $(".rd", root).classList.toggle("hide-en", !prefs.en);
  }));
  $("#rdPlay").addEventListener("click", async () => {
    stop();
    const token = playing, stops = stopCount();
    $("#rdPlay").hidden = true; $("#rdStop").hidden = false;
    for (let i = 0; i < r.lines.length; i++) {
      if (token !== playing) return;
      mark(i);
      $$(".rd-line", root)[i].scrollIntoView({ block: "nearest", behavior: "smooth" });
      const done = await say(r.lines[i].hz);
      await new Promise((res) => setTimeout(res, 450));
      // Stopped from outside (leaving the app, another sound): end here, or the next line would start by itself.
      if (done === null || stopCount() !== stops) { if (token === playing && root.contains($("#rdPlay"))) { playing++; idle(); } return; }
    }
    if (token === playing) stop();
  });
  $("#rdStop").addEventListener("click", stop);
  $("#rdBack").addEventListener("click", () => { stop(); hideGloss(); back(); });
  $("#rdQuiz")?.addEventListener("click", () => { stop(); hideGloss(); textQuiz(ui, [r], { back: () => reader(ui, r, back), single: r }); });
  scrollTo(0, 0);
}

/* ---------- Questions about texts ---------- */
// opts: { back, single (one text: all its questions), items (otherwise: a round, from lesson-exercises.js) }
export function textQuiz(ui, readings, { back, single, items } = {}) {
  const qs = readings.flatMap((r) => (r.questions || []).map((q, i) => ({ r, q, i })));
  if (!qs.length) {
    ui.body().innerHTML = `<div class="panel"><p>No questions in these lessons yet.</p>${ui.backBtn()}</div>`;
    return ui.wireBack(ui.body());
  }
  ui.choiceQuiz({
    kind: "reading-q", title: single ? `${single.title} · questions` : "Read & answer", key: "rq:", silent: true,
    // One text: all its questions. All texts: the round the caller picks.
    ...(single ? { words: qs, count: qs.length } : { items }),
    id: (x) => `${x.r.key}#${x.i}`, label: (x) => x.r.title,
    ask: (x) => ({ html: `<details class="rd-peek" ${single ? "" : "open"}><summary>${x.r.title} · show text</summary>
        <div class="rd-mini">${x.r.lines.map((l) => `<div class="rd-mline"><span class="who">${l.who}</span><div><span data-en-src${l.en ? ` data-en-done="1"` : ""}>${l.hz}</span><span class="q-py">${l.py ? tonePy(l.py) : pyOf(l.hz)}</span>${l.en ? `<span class="q-en" lang="en">${esc(l.en)}</span>` : ""}</div></div>`).join("")}</div></details>
        <p class="hint">${esc(x.q.q)}</p>` }),
    explain: (x) => keyOf.reading(x.q),
    makeOptions: (x) => x.q.options.map((o, i) => ({ t: o, html: /\p{Script=Han}/u.test(o) ? `<span class="hz" style="font-size:1.25rem">${esc(o)}</span>` : `<span class="en">${esc(o)}</span>`, correct: i === x.q.answer })),
    reveal: (x) => `<span class="muted">Answer:</span> <b>${esc(x.q.options[x.q.answer])}</b>`,
    onDone: (right, total) => {
      if (single) progress.record("r:" + single.key, { ok: right === total, miss: total - right });
    },
    back,
  });
}

/* ---------- Build the sentence ---------- */

// opts.all: use every sentence given (Review picks them); opts.round: a function that picks a round
// (a lesson's, from lesson-exercises.js); otherwise a round of 8 of the ones not built yet.
// opts.then: continue a review chain. The loop itself is the shared quiz round (quiz-round.js).
export function orderGame(ui, sentences, opts = {}) {
  let keys = null; // the question on screen's own keys
  return runRound({
    kind: "order", title: "Build the sentence", head: "组句 · Build the sentence", scoreNote: "first try",
    key: (e) => keys?.(e) || false,
    items: opts.all ? buildable(sentences) : opts.round || (() => pickRound(buildable(sentences), (s) => "o:" + s.hz, progress.get, 8)),
    label: (s) => s.hz, then: opts.then, host: ui.body, back: ui.goBack, lesson: ui.lesson(), pinyin: { annotateText: false },
    skip: "不知道 · Don't know",
    ask(s, q) {
      let pool = shuffle(s.parts.map((t, i) => ({ t, i })));
      // Never start already in order.
      if (pool.every((p, k) => p.i === k)) pool = pool.reverse();
      const picked = [];
      let tries = 0, answered = false;
      q.draw(`<p class="prompt-big" style="font-size:1.2rem">${esc(s.en)}</p>
        <div class="controls"><button class="btn" type="button" data-say="${esc(s.hz)}">${icon("speaker")} Hint: listen</button></div>
        <div class="build" id="oAnswer" aria-label="Your sentence"></div>
        <div class="build pool" id="oPool"></div>
        <div class="status" id="oStatus" aria-live="polite"></div>
        <div class="answer" id="oReveal" hidden></div>`);
      const el = q.el, ans = $("#oAnswer", el), poolEl = $("#oPool", el), st = $("#oStatus", el), reveal = $("#oReveal", el);
      // Keyboard (PC): the arrows move between the words (main.js), Enter moves the word in focus, Backspace takes
      // the last word back. Every move redraws the chips, so focus goes to the word now in the same place.
      const refocus = (row, k) => {
        const all = $$(".chip:not(:disabled)", row);
        (all[Math.min(k, all.length - 1)] || $(".chip:not(:disabled)", poolEl) || $(".chip:not(:disabled)", ans))?.focus();
      };
      const draw = () => {
        ans.innerHTML = picked.map((p, k) => `<button type="button" class="chip on" data-k="${k}">${p.t}<span class="c-py">${pyOf(p.t)}</span></button>`).join("") || `<span class="muted">Tap the words below in the right order</span>`;
        poolEl.innerHTML = pool.map((p, k) => `<button type="button" class="chip" data-p="${k}">${p.t}<span class="c-py">${pyOf(p.t)}</span></button>`).join("");
        // e.detail is 0 for a click made with Enter or space, so a tap never leaves a focus ring behind.
        $$("[data-k]", ans).forEach((b) => b.addEventListener("click", (e) => {
          const k = +b.dataset.k;
          pool.push(picked.splice(k, 1)[0]);
          draw();
          if (!e.detail) refocus(picked.length ? ans : poolEl, k);
        }));
        $$("[data-p]", poolEl).forEach((b) => b.addEventListener("click", (e) => {
          const k = +b.dataset.p;
          picked.push(pool.splice(k, 1)[0]);
          draw();
          if (!e.detail && pool.length) refocus(poolEl, k);
          if (!pool.length) check();
        }));
      };
      keys = (e) => {
        if (answered || e.key !== "Backspace" || !picked.length) return false;
        pool.push(picked.pop());
        draw();
        refocus(poolEl, pool.length - 1);
        return true;
      };
      // Tries until it is right: right the first time counts, put right later is done for the lesson.
      const check = () => {
        if (answered) return;
        const ok = picked.map((p) => p.t).join("") === s.parts.join("");
        tries++;
        if (ok) {
          answered = true;
          progress.record("o:" + s.hz, { ok: tries === 1, miss: tries - 1, fix: tries > 1 }, { sfx: "right" });
          st.style.color = "";
          st.textContent = tries === 1 ? "对了！Correct!" : "对了！Got it.";
          reveal.innerHTML = `<span class="hz" style="font-size:1.3rem">${charLinks(s.hz)}</span> <span class="py">${tonePy(s.py)}</span>`;
          reveal.hidden = false;
          poolEl.innerHTML = "";
          $$(".chip", ans).forEach((c) => (c.disabled = true));
          q.done(tries === 1);
          say(s.hz);
        } else {
          sfx("wrong");
          st.style.color = "var(--cinnabar)";
          st.textContent = tries >= 2 ? `Not yet. It starts with “${s.parts[0]}”. Tap words to move them back.` : "Not quite. Tap words to move them back and try again.";
        }
      };
      draw();
      // Give up: show the order and explain it word by word.
      return {
        skip() {
          if (answered) return;
          answered = true;
          progress.record("o:" + s.hz, { ok: false, miss: 1 });
          st.style.color = "";
          st.textContent = "No problem. Here is the answer.";
          ans.innerHTML = s.parts.map((t) => `<button type="button" class="chip on" disabled>${esc(t)}<span class="c-py">${pyOf(t)}</span></button>`).join("");
          poolEl.innerHTML = "";
          const gloss = s.parts.filter((t) => DICT[t] && /[㐀-鿿]/.test(t))
            .map((t) => `<span class="hz">${charLinks(esc(t))}</span> <span class="py">${tonePy(DICT[t].py)}</span> ${esc(DICT[t].en)}`).join(" · ");
          reveal.innerHTML = `<span class="hz" style="font-size:1.3rem">${charLinks(s.hz)}</span> <span class="py">${tonePy(s.py)}</span>
            <div class="why"><p><span class="why-lbl">Means</span> ${esc(s.en)}</p>${gloss ? `<p><span class="why-lbl">Word by word</span> ${gloss}</p>` : ""}</div>`;
          reveal.hidden = false;
          q.done(false);
          say(s.hz);
        },
      };
    },
  });
}

/* ---------- How do you read it? (pick the pinyin) ---------- */
// What a wrong pinyin choice is: another word's reading, or the same sounds with other tones.
const TONE = ["", "1st (flat)", "2nd (rising)", "3rd (dip)", "4th (falling)", "neutral"];
function pinyinNote(x, w, words) {
  const flat = (s) => s.replace(/\s/g, "");
  const other = words.find((o) => o.w !== w.w && flat(o.py) === x);
  if (other) return `<span class="py">${tonePy(x)}</span>: that is how you read <span class="hz">${esc(other.w)}</span> ${esc(other.en)}.`;
  const a = toneSyllables(x), b = toneSyllables(w.py);
  if (a.length !== b.length || a.some((s, i) => s.p !== b[i].p)) return "";
  const diff = b.map((s, i) => (s.tone !== a[i].tone ? `<span class="py">${tonePy(s.s)}</span> is ${TONE[s.tone]} tone, not ${TONE[a[i].tone]}` : "")).filter(Boolean);
  return diff.length ? `<span class="py">${tonePy(x)}</span>: same sounds, wrong tone. ${diff.join("; ")}.` : "";
}
// Wrong choices: the same syllables with a different tone, plus another word's pinyin.
// words: the pool for wrong answers; items(): the round (from lesson-exercises.js).
export function pinyinQuiz(ui, words, items) {
  ui.choiceQuiz({
    kind: "read-pinyin", title: "How do you read it?", key: "rp:", noPinyin: true,
    items,
    ask: (w) => ({ html: `<div class="big-hz">${w.w}</div><p class="hint">Which pinyin is right?</p>` }),
    makeOptions: (w) => {
      const correct = w.py.replace(/\s/g, "");
      const wrong = toneVariants(w.py).slice(0, 2);
      const others = shuffle(words.filter((x) => x.w !== w.w && x.w.length === w.w.length)).map((x) => x.py.replace(/\s/g, ""));
      for (const o of others) if (wrong.length < 3 && o !== correct && !wrong.includes(o)) wrong.push(o);
      return [{ html: `<span class="py" style="font-size:1.25rem">${tonePy(correct)}</span>`, correct: true },
        ...wrong.slice(0, 3).map((x) => ({ html: `<span class="py" style="font-size:1.25rem">${tonePy(x)}</span>`, correct: false, note: pinyinNote(x, w, words) }))];
    },
    reveal: (w) => `<span class="hz">${w.w}</span> <span class="py">${tonePy(w.py)}</span> <span class="muted">${esc(w.en)}</span> ${sayBtns(w.w, w.py, true)}`,
  });
}
