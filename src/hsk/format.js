// HSK mock exams: the classic HSK 3 and HSK 4 papers (real past papers, owner only). Pure: no DOM.
//
// A paper (data-src/private/hsk/<id>.json, uploaded by scripts/upload-hsk.mjs) has parts L1… R1… W1…, each
// with a kind. This file knows the shape of each level and flattens a paper into its three sections.
//
//   kind      the learner…                                   answer in the paper   answer value in a run
//   pick      picks a letter from the group's options          "A"                   "A"
//   judge     says ✓ or ✗ about the ★ statement                true / false          true / false
//   choice    picks one of 3 (HSK 3) or 4 (HSK 4) options      0-based index         index
//   order     puts the word tiles in order                     sentence (or list)    [tile indexes]
//   order3    puts the three sentences A B C in order          "BAC"                 "BAC"
//   hanzi     writes the character for the pinyin, by hand     the character         true / false (written right)
//   sentence  writes a sentence with the word (self-marked)    model answers         { text, ok }

export const SECTIONS = [
  { id: "listen", cn: "听力", en: "Listening" },
  { id: "read", cn: "阅读", en: "Reading" },
  { id: "write", cn: "书写", en: "Writing" },
];
export const SECTION_OF = { L: "listen", R: "read", W: "write" };

// Minutes as printed on the papers' covers. After the recording the learner gets CHECK_MINUTES to check the
// listening answers (the real exam gives this time to fill in the answer sheet).
export const LEVELS = {
  3: { id: 3, name: "HSK 3", cn: "三级", questions: 80, minutes: { read: 30, write: 15 } },
  4: { id: 4, name: "HSK 4", cn: "四级", questions: 100, minutes: { read: 40, write: 25 } },
};
export const CHECK_MINUTES = 5;
export const PASS = 180;
export const MAX = 300;

export const KIND_EN = {
  pick: "Match", judge: "True or false", choice: "Choose the answer", order: "Order the words",
  order3: "Order the sentences", hanzi: "Write the character", sentence: "Write a sentence",
};
const NUM = ["", "一", "二", "三", "四", "五"];
export const partName = (pid) => `第${NUM[+pid.slice(1)] || pid.slice(1)}部分`;
export const sectionOf = (pid) => SECTION_OF[pid[0]];

// Each question with what the screen needs from its part: { ...q, part, kind, group (pick options), sec }.
export function flatten(paper) {
  const out = [];
  for (const p of paper.parts) {
    for (const q of p.questions) {
      const group = (p.groups || []).find((g) => q.n >= g.from && q.n <= g.to) || null;
      out.push({ ...q, part: p.id, kind: p.kind, sec: sectionOf(p.id), options: q.options || group?.options || [], group: group ? `${p.id}:${group.from}` : null });
    }
  }
  return out.sort((a, b) => a.n - b.n);
}

// The three sections in order, each with its questions (only the parts asked for, in practice).
export function sectionsOf(paper, only = null) {
  const qs = flatten(paper).filter((q) => !only || only.includes(q.part));
  return SECTIONS.map((s) => ({ ...s, questions: qs.filter((q) => q.sec === s.id) })).filter((s) => s.questions.length);
}

export const minutesOf = (paper, sec) => paper.sectionMinutes?.[sec] || LEVELS[paper.level]?.minutes[sec] || 30;
export const partIds = (paper) => paper.parts.map((p) => p.id);
