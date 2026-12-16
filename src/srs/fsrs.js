// FSRS-6, the scheduler Anki uses by default (open-spaced-repetition, MIT): the memory model, plus Anki's
// learning steps, interval fuzz and leech rule around it. Pure: no storage, no DOM.
// The memory math matches ts-fsrs 6 exactly (tests/fsrs.test.js checks it against the library).
//
// A card: { state, s, d, step, due, last, reps, lapses, susp, leech }
//   state  NEW | LEARNING | REVIEW | RELEARNING
//   s, d   stability (days until recall falls to 90%) and difficulty (1–10)
//   step   which learning or relearning step it is on
//   due    ms: when it is shown next (review cards: the start of their day)
//   last   ms: last time it was graded
export const NEW = 0, LEARNING = 1, REVIEW = 2, RELEARNING = 3;
export const AGAIN = 1, HARD = 2, GOOD = 3, EASY = 4;

export const DEFAULT_W = Object.freeze([
  0.212, 1.2931, 2.3065, 8.2956, 6.4133, 0.8334, 3.0194, 0.001, 1.8722, 0.1666, 0.796,
  1.4835, 0.0614, 0.2629, 1.6483, 0.6014, 1.8729, 0.5425, 0.0912, 0.0658, 0.1542,
]);

export const DEFAULTS = Object.freeze({
  w: DEFAULT_W,
  retention: 0.9,
  learnSteps: [1, 10],   // minutes (Anki's default)
  relearnSteps: [10],
  maxIvl: 36500,         // days
  leech: 8,              // lapses that make a card a leech (then every half of that again)
  fuzz: true,
});

const S_MIN = 0.001, S_MAX = 36500;
const MIN = 6e4, DAY = 864e5;
const round8 = (x) => Math.round(x * 1e8) / 1e8;
const clamp = (x, lo, hi) => Math.min(Math.max(x, lo), hi);

/* ---------- days (a day starts at 4 AM local time, as in Anki) ---------- */
const ROLL = 4 * 36e5;
const local = (t) => t - new Date(t).getTimezoneOffset() * MIN;
export const dayNo = (t) => Math.floor((local(t) - ROLL) / DAY);
export function dayStart(n) {
  const guess = n * DAY + ROLL;
  return guess + new Date(guess).getTimezoneOffset() * MIN;
}

/* ---------- the memory model ---------- */
const decayOf = (w) => -w[20];
const factorOf = (w) => round8(Math.pow(0.9, 1 / decayOf(w)) - 1);

// Chance of recall after `days` for a memory of stability s.
export const retrievability = (days, s, w = DEFAULT_W) => round8(Math.pow(1 + (factorOf(w) * days) / s, decayOf(w)));

export const initStability = (g, w = DEFAULT_W) => clamp(w[g - 1], S_MIN, S_MAX);
const rawInitDifficulty = (g, w) => round8(w[4] - Math.exp((g - 1) * w[5]) + 1);
export const initDifficulty = (g, w = DEFAULT_W) => clamp(rawInitDifficulty(g, w), 1, 10);

function nextDifficulty(d, g, w) {
  const delta = -w[6] * (g - 3);
  const next = d + round8((delta * (10 - d)) / 9);
  return clamp(round8(w[7] * rawInitDifficulty(EASY, w) + (1 - w[7]) * next), 1, 10);
}
const recallStability = (d, s, r, g, w) => round8(clamp(
  s * (1 + Math.exp(w[8]) * (11 - d) * Math.pow(s, -w[9]) * (Math.exp((1 - r) * w[10]) - 1) * (g === HARD ? w[15] : 1) * (g === EASY ? w[16] : 1)),
  S_MIN, S_MAX));
const forgetStability = (d, s, r, w) => round8(clamp(
  w[11] * Math.pow(d, -w[12]) * (Math.pow(s + 1, w[13]) - 1) * Math.exp((1 - r) * w[14]), S_MIN, S_MAX));
function shortTermStability(s, g, w) {
  const sinc = Math.pow(s, -w[19]) * Math.exp(w[17] * (g - 3 + w[18]));
  return round8(clamp(s * (g >= HARD ? Math.max(sinc, 1) : sinc), S_MIN, S_MAX));
}

// The memory after grade g, `days` after the last review (null memory = first review).
export function nextMemory(mem, days, g, w = DEFAULT_W) {
  if (!mem) return { s: initStability(g, w), d: initDifficulty(g, w) };
  const { s, d } = mem;
  const r = retrievability(days, s, w);
  let ns;
  if (days === 0) ns = shortTermStability(s, g, w);
  else if (g === AGAIN) ns = clamp(round8(s / Math.exp(w[17] * w[18])), S_MIN, forgetStability(d, s, r, w));
  else ns = recallStability(d, s, r, g, w);
  return { s: ns, d: nextDifficulty(d, g, w) };
}

// Days until recall falls to the desired retention.
export function nextInterval(s, opts = DEFAULTS) {
  const w = opts.w || DEFAULT_W;
  const ivl = Math.max(Math.round((s / factorOf(w)) * (Math.pow(opts.retention, 1 / decayOf(w)) - 1)), 1);
  return Math.min(ivl, opts.maxIvl);
}

/* ---------- fuzz (Anki's ranges), the same on every device for the same review ---------- */
const FUZZ = [[2.5, 7, 0.15], [7, 20, 0.1], [20, Infinity, 0.05]];
export function fuzzRange(ivl, elapsed, maxIvl) {
  let delta = 1;
  for (const [a, b, f] of FUZZ) delta += f * Math.max(Math.min(ivl, b) - a, 0);
  ivl = Math.min(ivl, maxIvl);
  let lo = Math.max(2, Math.round(ivl - delta));
  const hi = Math.min(Math.round(ivl + delta), maxIvl);
  if (ivl > elapsed) lo = Math.max(lo, elapsed + 1);
  return [Math.min(lo, hi), hi];
}
export function seeded(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function fuzzed(ivl, elapsed, opts, rand) {
  if (!opts.fuzz || ivl < 2.5) return ivl;
  const [lo, hi] = fuzzRange(ivl, elapsed, opts.maxIvl);
  return Math.floor(rand() * (hi - lo + 1) + lo);
}

/* ---------- one answer ---------- */
export const newCard = () => ({ state: NEW, s: 0, d: 0, step: 0, due: 0, last: 0, reps: 0, lapses: 0, susp: false, leech: false });

// Delay for a learning step: Hard repeats the step (on the first step, halfway to the second, as Anki does).
function stepDelay(steps, step) {
  if (step > 0) return steps[step];
  return steps.length > 1 ? (steps[0] + steps[1]) / 2 : Math.min(steps[0] * 1.5, steps[0] + 1440);
}

// All four outcomes at once, so Hard ≤ Good < Easy holds for graduating intervals, as in Anki.
// seed: a string unique to this review (card id + time), so fuzz is the same when another device replays it.
export function preview(card, now, seed = "", opts = DEFAULTS) {
  const o = { ...DEFAULTS, ...opts };
  const w = o.w;
  const today = dayNo(now);
  const elapsed = card.state === NEW ? 0 : Math.max(0, today - dayNo(card.last));
  const rand = seeded(seed);
  const out = {};
  const ivls = {};
  for (const g of [AGAIN, HARD, GOOD, EASY]) {
    const mem = nextMemory(card.state === NEW ? null : { s: card.s, d: card.d }, elapsed, g, w);
    const c = { ...card, ...mem, last: now, reps: card.reps + 1 };
    const learning = card.state === NEW || card.state === LEARNING;
    const steps = learning ? o.learnSteps : o.relearnSteps;
    if (card.state === REVIEW) {
      if (g === AGAIN) {
        c.lapses = card.lapses + 1;
        if (o.relearnSteps.length) { c.state = RELEARNING; c.step = 0; c.due = now + o.relearnSteps[0] * MIN; }
        else ivls[g] = c;
      } else ivls[g] = c;
    } else {
      const step = card.state === NEW ? 0 : card.step;
      if (!steps.length || g === EASY || (g === GOOD && step + 1 >= steps.length)) ivls[g] = c;
      else {
        c.state = card.state === NEW ? LEARNING : card.state;
        c.step = g === AGAIN ? 0 : g === HARD ? step : step + 1;
        c.due = now + (g === HARD ? stepDelay(steps, step) : steps[c.step]) * MIN;
      }
    }
    out[g] = c;
  }
  // Cards leaving (re)learning or staying in review get a day interval.
  const days = {};
  for (const g of Object.keys(ivls).map(Number)) days[g] = fuzzed(nextInterval(ivls[g].s, o), elapsed, o, rand);
  if (card.state === REVIEW) {
    if (days[HARD] != null && days[GOOD] != null) {
      days[HARD] = Math.min(days[HARD], days[GOOD]);
      days[GOOD] = Math.max(days[GOOD], days[HARD] + 1);
    }
    if (days[EASY] != null && days[GOOD] != null) days[EASY] = Math.max(days[EASY], days[GOOD] + 1);
  } else if (days[EASY] != null && days[GOOD] != null) days[EASY] = Math.max(days[EASY], days[GOOD] + 1);
  for (const g of Object.keys(days).map(Number)) {
    const c = ivls[g];
    c.state = REVIEW; c.step = 0; c.ivl = days[g];
    c.due = dayStart(today + days[g]);
  }
  const lapsed = out[AGAIN];
  if (lapsed.lapses > card.lapses && lapsed.lapses >= o.leech && (lapsed.lapses - o.leech) % Math.max(1, Math.ceil(o.leech / 2)) === 0) {
    lapsed.leech = true;
    lapsed.susp = true;
  }
  return out;
}

export const answer = (card, g, now, seed, opts) => preview(card, now, seed, opts)[g];

// What a button shows: "<1m", "10m", "1d", "3.5mo", "1.2y".
export function delayLabel(next, now) {
  if (next.state === REVIEW && next.ivl) {
    const d = next.ivl;
    if (d < 30) return `${d}d`;
    if (d < 365) return `${Math.round((d / 30) * 10) / 10}mo`;
    return `${Math.round((d / 365) * 10) / 10}y`;
  }
  const m = Math.round((next.due - now) / MIN);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  return `${Math.round((m / 60) * 10) / 10}h`;
}
