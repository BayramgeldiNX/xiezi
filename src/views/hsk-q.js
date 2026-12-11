// HSK mock exams: one question of a real paper on screen, for the mock (hsk-exam.js), practice and the mistakes
// list (hsk.js). Kinds and answer values: src/hsk/format.js.
//
//   drawQuestion(el, q, { value, onAnswer(v), assets, reveal, readonly })
//     reveal    show the right answer (and the transcript for listening)
//     readonly  no input (the mistakes list)
//   player()    one <audio> element, made on a tap so phones allow it: play(url), stop(), playLines(lines)
import { $, $$, esc } from "../lib/util.js";
import { icon } from "../lib/icons.js";
import { say, stopSpeech } from "../lib/speech.js";
import { gridSVG, makeWriter, trackWriter } from "../lib/draw.js";
import { ensureChars } from "../data/strokes.js";
import { isRight, rightText, givenText, builtOf } from "../hsk/grade.js";
import { partName, KIND_EN, SECTIONS } from "../hsk/format.js";

const LETTERS = "ABCD";
const secName = (q) => SECTIONS.find((s) => s.id === q.sec)?.cn || "";
export const qLabel = (q) => `${q.n}. ${secName(q)} ${partName(q.part)}`;
// The spoken line without its speaker tag (男：/女：/问：).
export const lineText = (l) => String(l).replace(/^(男|女|问)[：:]\s*/, "");

function transcriptHtml(q) {
  if (q.sec !== "listen" || !q.transcript?.length) return "";
  const lines = [...(q.passage ? [q.lead, q.passage].filter(Boolean) : []), ...q.transcript];
  return `<div class="hk-script"><span class="lbl">听力材料 Transcript</span>${lines.map((l) => `<p>${esc(l)}</p>`).join("")}</div>`;
}
function passageHtml(q) {
  if (q.sec === "listen") return ""; // a listening passage is heard, not shown
  const t = q.passage || (q.kind === "choice" || q.kind === "judge" ? q.text : "");
  return t ? `<div class="hk-passage zh">${esc(t)}</div>` : "";
}
const star = (t) => `★ ${esc(String(t || "").replace(/^★\s*/, ""))}`;
const blankHtml = (t) => esc(t).replace(/（\s*）|\(\s*\)|_{2,}/g, '<span class="hk-blank">（　　）</span>');

export function drawQuestion(el, q, ctx = {}) {
  const { value, reveal = false, readonly = false } = ctx;
  const locked = readonly || reveal;
  const answer = (v) => { if (!locked) ctx.onAnswer?.(v); };
  let body = "";
  switch (q.kind) {
    case "pick": body = pickHtml(q, ctx); break;
    case "judge": body = `${q.sec === "listen" ? "" : passageHtml(q)}<p class="hk-star zh">${star(q.statement)}</p>
      <div class="choices hk-judge" role="group">${[true, false].map((v) => `<button class="choice" type="button" data-v="${v}" aria-pressed="false"><span>${v ? "✓ 对" : "✗ 错"}</span></button>`).join("")}</div>`; break;
    case "choice": body = `${passageHtml(q)}${q.sec === "listen" ? "" : q.question ? `<p class="hk-star zh">${star(q.question)}</p>` : ""}
      <div class="choices ex-choices" role="group">${q.options.map((o, i) => `<button class="choice" type="button" data-v="${i}" aria-pressed="false"><span class="hk-let">${LETTERS[i]}</span><span class="hz">${esc(o)}</span></button>`).join("")}</div>`; break;
    case "order": body = `<div class="build ex-line" data-line aria-label="Your sentence"></div><div class="build pool" data-pool></div>`; break;
    case "order3": body = `<div class="hk-three">${q.tiles.map((t, i) => `<button class="hk-sent" type="button" data-l="${LETTERS[i]}"><span class="hk-let">${LETTERS[i]}</span><span class="zh">${esc(t)}</span></button>`).join("")}</div>
      <div class="hk-order3" data-line></div>`; break;
    case "hanzi": body = `<p class="hk-fill zh">${hanziLine(q)}</p><div class="hk-hw" data-hw></div>`; break;
    case "sentence": body = `<div class="hk-pic-one">${pic(ctx, q.img)}</div><p class="hk-word zh">${esc(q.word)}</p>
      <textarea class="hk-text" rows="2" lang="zh" placeholder="用这个词写一个句子 · Write one sentence with this word" ${locked ? "disabled" : ""}>${esc(value?.text || "")}</textarea>`; break;
  }
  el.innerHTML = `${q.kind === "pick" && q.sec !== "listen" && q.text ? `<p class="hk-stem zh">${blankHtml(q.text)}</p>` : ""}${body}
    ${(reveal || readonly) && !(q.kind === "sentence" && typeof value?.ok !== "boolean") ? verdictHtml(q, value) : ""}${reveal || readonly ? transcriptHtml(q) : ""}`;

  // Wire the inputs and paint the current answer.
  const btns = $$("[data-v]", el);
  if (btns.length) {
    const parse = (s) => (q.kind === "choice" ? +s : q.kind === "judge" ? s === "true" : s);
    btns.forEach((b) => {
      const v = parse(b.dataset.v), on = value === v;
      b.classList.toggle("sel", on); b.setAttribute("aria-pressed", on);
      if (reveal || readonly) { b.classList.toggle("right", v === q.answer); b.classList.toggle("wrong", on && v !== q.answer); }
      b.disabled = locked;
      b.addEventListener("click", () => answer(v));
    });
  }
  if (q.kind === "order") drawOrder(el, q, value, locked, answer);
  if (q.kind === "order3") drawOrder3(el, q, value, locked, answer);
  if (q.kind === "hanzi" && !locked) drawHanzi(el, q, value, ctx);
  if (q.kind === "sentence" && !locked) $("textarea", el).addEventListener("input", (e) => answer({ text: e.target.value }));
}

// HSK 3 writing part 2: the sentence with the pinyin over the blank.
function hanziLine(q) {
  const t = esc(q.text || "");
  const py = `<span class="hk-py">${esc(q.pinyin || "")}</span>`;
  const m = t.match(/（\s*[a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]*\s*）|\(\s*[a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü]*\s*\)/i);
  return m ? t.replace(m[0], `<span class="hk-blank hk-pyblank">${py}（　）</span>`) : `${t} ${py}`;
}

const pic = (ctx, file) => {
  const u = file && ctx.assets?.pic(file);
  return u ? `<img src="${u}" alt="" draggable="false">` : `<span class="hk-nopic">${file ? "Picture not saved yet" : ""}</span>`;
};
function pickHtml(q, ctx) {
  const imgs = q.options.some((o) => o.img);
  return `<div class="${imgs ? "hk-pics" : "hk-opts"}" role="group">${q.options.map((o) => `<button class="${imgs ? "hk-pic" : "choice hk-opt"}" type="button" data-v="${esc(o.id)}" aria-pressed="false">
    <span class="hk-let">${esc(o.id)}</span>${imgs ? pic(ctx, o.img) : `<span class="zh">${esc(o.text || "")}</span>`}</button>`).join("")}</div>`;
}

function verdictHtml(q, value) {
  const ok = isRight(q, value);
  const mine = q.kind === "hanzi" ? (value === undefined ? "—" : value ? "written right" : "not written right") : givenText(q, value);
  return `<div class="hk-verdict ${ok ? "ok" : "no"}">
    <p><b>${ok ? "对 Right" : "错 Wrong"}</b>${ok && q.kind !== "sentence" ? "" : ` · Your answer: <span class="zh">${esc(mine)}</span>`}</p>
    ${ok && q.kind !== "sentence" ? "" : `<p>Right answer: <span class="zh">${esc(rightText(q))}</span></p>`}</div>`;
}

const chip = (w, attr, on) => `<button type="button" class="chip${on ? " on" : ""}" ${attr}><span class="zh">${esc(w)}</span></button>`;
function drawOrder(el, q, value, locked, answer) {
  const line = $("[data-line]", el), pool = $("[data-pool]", el);
  const placed = Array.isArray(value) ? value : [];
  line.innerHTML = placed.map((i, k) => chip(q.tiles[i], `data-k="${k}"`, true)).join("") || `<span class="muted">Tap the words below in the right order</span>`;
  pool.innerHTML = q.tiles.map((w, i) => (placed.includes(i) ? "" : chip(w, `data-p="${i}"`, false))).join("");
  if (locked) return $$("button", el).forEach((b) => (b.disabled = true));
  $$("[data-k]", line).forEach((b) => b.addEventListener("click", () => { const next = placed.filter((_, k) => k !== +b.dataset.k); answer(next.length ? next : null); }));
  $$("[data-p]", pool).forEach((b) => b.addEventListener("click", () => answer([...placed, +b.dataset.p])));
}
function drawOrder3(el, q, value, locked, answer) {
  const line = $("[data-line]", el), got = typeof value === "string" ? value : "";
  line.innerHTML = got ? `${[...got].map((l) => `<span class="hk-let on">${l}</span>`).join("")}${locked ? "" : `<button class="btn ghost sm" type="button" data-clear>Clear</button>`}` : `<span class="muted">Tap the sentences in the right order</span>`;
  $$(".hk-sent", el).forEach((b) => {
    b.classList.toggle("used", got.includes(b.dataset.l));
    b.disabled = locked || got.includes(b.dataset.l);
    b.addEventListener("click", () => answer(got + b.dataset.l));
  });
  $("[data-clear]", line)?.addEventListener("click", () => answer(null));
}

// Written by hand like a test's dictation: no outline, the first wrong stroke makes it wrong.
function drawHanzi(el, q, value, ctx) {
  const hw = $("[data-hw]", el);
  if (typeof value === "boolean") { hw.innerHTML = `<p class="ex-written">Done</p>`; return; }
  hw.innerHTML = `<div class="dict-boxes stack"><div class="box on">${gridSVG()}<div class="hw"></div></div></div>
    <button class="btn ghost" type="button" data-skip>Skip</button>`;
  let finished = false;
  const done = (ok) => { if (!finished) { finished = true; ctx.onAnswer?.(ok); } };
  ensureChars(q.answer).then(() => {
    if (!hw.isConnected) return;
    const box = $(".hw", hw), size = Math.round(box.getBoundingClientRect().width) || 160;
    const w = trackWriter(makeWriter(box, q.answer, size, { showOutline: false }));
    w.quiz({
      showHintAfterMisses: false, highlightOnComplete: false,
      onCorrectStroke: () => ctx.onStart?.(),
      onMistake: () => { ctx.onStart?.(); done(false); },
      onComplete: () => setTimeout(() => done(true), 400),
    });
  }).catch(() => { hw.innerHTML = `<p class="note">The strokes for this character could not load.</p>`; });
  $("[data-skip]", hw).addEventListener("click", () => done(false));
}

/* ---------- Sound ---------- */
// One audio element for a whole sitting, made inside a tap (phones only let a page play after a tap).
export function player() {
  const el = new Audio();
  el.preload = "auto";
  let stopped = false, cur = null;
  const play = (url) => new Promise((resolve) => {
    stopped = false;
    const end = (ok) => { el.onended = el.onerror = el.onpause = null; cur = null; resolve(ok); };
    cur = end;
    el.onended = () => end(true);
    el.onerror = () => end(false);
    el.onpause = () => { if (!el.ended) end(null); }; // cut off (the app was hidden, or stop())
    el.src = url;
    el.play().catch(() => end(false));
  });
  // No recording: the device's voice reads the lines.
  const playLines = async (lines) => {
    stopped = false;
    for (const l of lines) {
      if (stopped) return null;
      const r = await say(lineText(l));
      if (r === null || stopped) return null;
      await new Promise((r2) => setTimeout(r2, 350));
    }
    return true;
  };
  const stop = () => { stopped = true; try { el.pause(); } catch {} cur?.(null); stopSpeech(); };
  // A silent start inside the tap unlocks the element on iOS.
  const unlock = () => { try { el.muted = true; el.play().then(() => { el.pause(); el.muted = false; }, () => { el.muted = false; }); } catch {} };
  return { play, playLines, stop, unlock };
}
// What the recording of a question says (the device's voice reads it when there is no recording).
export const spokenLines = (q) => [...(q.passage && q.shared?.[0] === q.n ? [q.lead, q.passage].filter(Boolean) : []), `第${q.n}题`, ...(q.transcript || [])];
export const wait = (ms) => new Promise((r) => setTimeout(r, ms));
export { KIND_EN, builtOf };
export const playIcon = () => icon("speaker");

// What to say when no papers could be fetched, by the reason (lastStatus in papers.js). Empty while still loading.
export function whyNoPapers(status, owner) {
  if (status === "loading") return "Fetching the papers…";
  if (status === "signed-out") return `<a href="#" data-signin>Sign in</a> to fetch the papers.`;
  if (status === "not-owner" || (!owner && status === "ok")) return "Real papers open on the owner's account.";
  if (status === "offline") return `Can't reach the server. Check the internet or VPN. <button class="btn" type="button" data-retry>Try again</button>`;
  return `The papers didn't load (${esc(status)}). <button class="btn" type="button" data-retry>Try again</button>`;
}
