// Uploads the HSK mock papers (data-src/private/hsk/<id>.json with img/<id>/ and audio/<id>/, not in the
// repository) to owner-only Firestore (books/** in firestore.rules), for src/hsk/papers.js:
//   books/hsk-mock/meta/index        { list: JSON [{ id, level, title, v }] }
//   books/hsk-mock/papers/<id>       { json: the paper plus v and assets { <name>: chunk }, v }
//   books/hsk-mock/assets/<id>-<k>   { a: { i_<picture>: WebP bytes, a_<clip>: MP3 bytes } }   each under 900 KB
// v is a hash of the paper and its files, so the app fetches a paper again only when it changed. Only changed
// documents are written (data-src/private/hsk/.uploaded.json remembers what was sent). Also writes index.json
// there for npm run dev. Uses the Firebase CLI login on this computer. Prints no secrets.
//   npm run upload:hsk [-- H31001 …] [--dry]
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { API, accessToken } from "./lib-firebase.mjs";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "data-src", "private", "hsk");
const DRY = process.argv.includes("--dry");
const only = process.argv.slice(2).filter((a) => /^H\d+$/.test(a));
const MAX = 900_000;
const SENT = path.join(DIR, ".uploaded.json");
const sent = fs.existsSync(SENT) ? JSON.parse(fs.readFileSync(SENT, "utf8")) : {};
const sha = (b) => crypto.createHash("sha1").update(b).digest("hex");

const ids = fs.readdirSync(DIR).filter((f) => /^H\d+\.json$/.test(f)).map((f) => f.slice(0, -5)).sort();
const papers = [];
for (const id of ids) {
  const paper = JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), "utf8"));
  const files = [];
  const add = (dir, prefix, strip) => {
    const d = path.join(DIR, dir, id);
    if (!fs.existsSync(d)) return;
    for (const f of fs.readdirSync(d).sort()) if (f.endsWith(strip)) files.push({ name: prefix + f.slice(0, -strip.length), buf: fs.readFileSync(path.join(d, f)) });
  };
  add("img", "i_", ".webp");
  add("audio", "a_", ".mp3");
  // Pack the files into chunks under MAX bytes, in name order.
  const chunks = [[]];
  let size = 0;
  for (const f of files) {
    if (size + f.buf.length > MAX && chunks.at(-1).length) { chunks.push([]); size = 0; }
    chunks.at(-1).push(f); size += f.buf.length;
  }
  const assets = {};
  chunks.forEach((c, k) => c.forEach((f) => (assets[f.name] = k)));
  const v = parseInt(sha(JSON.stringify(paper) + files.map((f) => f.name + sha(f.buf)).join()).slice(0, 8), 16);
  papers.push({ id, paper: { ...paper, v, assets }, chunks: files.length ? chunks : [], v, clips: files.filter((f) => f.name.startsWith("a_")).length });
}

const list = papers.map((p) => ({ id: p.id, level: p.paper.level, title: p.paper.title, v: p.v }));
fs.writeFileSync(path.join(DIR, "index.json"), JSON.stringify(list, null, 1));
for (const p of papers) {
  const listen = p.paper.parts.filter((x) => x.id.startsWith("L")).reduce((n, x) => n + x.questions.length, 0);
  if (p.clips < listen) console.log(`  ${p.id}: only ${p.clips} recordings for ${listen} listening questions (run npm run gen:hsk-audio)`);
}

const token = DRY ? null : await accessToken();
// A dropped connection (common over the VPN) is tried again; what was sent is saved after every document,
// so a run that still fails picks up where it stopped.
async function put(doc, fields) {
  if (DRY) return;
  const body = JSON.stringify({ fields });
  for (let tries = 1; ; tries++) {
    try {
      const r = await fetch(`${API}/${doc}`, { method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body });
      if (!r.ok) throw new Error(`${doc}: ${r.status} ${(await r.text()).slice(0, 300)}`);
      return;
    } catch (e) {
      if (tries >= 5 || !/fetch failed|ECONNRESET|ETIMEDOUT|socket/i.test(`${e.message} ${e.cause?.code || ""}`)) throw e;
      console.log(`  ${doc}: connection lost, trying again (${tries})`);
      await new Promise((r) => setTimeout(r, 3000 * tries));
    }
  }
}
const save = () => fs.writeFileSync(SENT, JSON.stringify(sent, null, 1));
const str = (s) => ({ stringValue: s });
let docs = 0, kb = 0;
for (const p of papers) {
  if (only.length && !only.includes(p.id)) continue;
  for (const [k, c] of p.chunks.entries()) {
    const doc = `books/hsk-mock/assets/${p.id}-${k}`, tag = sha(c.map((f) => f.name + sha(f.buf)).join());
    if (sent[doc] === tag) continue;
    await put(doc, { a: { mapValue: { fields: Object.fromEntries(c.map((f) => [f.name, { bytesValue: f.buf.toString("base64") }])) } } });
    sent[doc] = tag; save(); docs++; kb += c.reduce((s, f) => s + f.buf.length, 0) / 1024;
  }
  const doc = `books/hsk-mock/papers/${p.id}`, json = JSON.stringify(p.paper);
  if (sent[doc] !== sha(json)) { await put(doc, { json: str(json), v: { integerValue: String(p.v) } }); sent[doc] = sha(json); save(); docs++; kb += json.length / 1024; }
  console.log(`${p.id}: ${p.chunks.length} chunks, ${p.clips} recordings, v ${p.v}`);
}
const idx = JSON.stringify(list);
if (sent["index"] !== sha(idx)) { await put("books/hsk-mock/meta/index", { list: str(idx) }); sent.index = sha(idx); docs++; }
if (!DRY) fs.writeFileSync(SENT, JSON.stringify(sent, null, 1));
console.log(`${DRY ? "Would write" : "Wrote"} ${docs} documents, ${Math.round(kb)} KB.`);
