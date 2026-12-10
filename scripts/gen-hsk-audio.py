"""Record the listening of the private HSK papers (data-src/private/hsk/H*.json) with edge-tts.
There is no original MP3, so the official 听力材料 is read by 4 voices:
男 = Yunxi, 女 = Xiaoxiao, 问 and the narrator = Yunyang.
Output: data-src/private/hsk/audio/<id>/<name>.mp3 (intro, end, P-<part>, <n>); each line is cached
once in audio/_lines/<sha1(voice|text)[:12]>.mp3 and joined with ffmpeg.
Usage: python scripts/gen-hsk-audio.py [H41002 ...] [--force]
"""
import asyncio
import hashlib
import json
import os
import pathlib
import re
import subprocess
import sys

import edge_tts

ROOT = pathlib.Path(__file__).resolve().parent.parent
HSK = ROOT / "data-src" / "private" / "hsk"
AUDIO = HSK / "audio"
LINES = AUDIO / "_lines"
M, F, N = "zh-CN-YunxiNeural", "zh-CN-XiaoxiaoNeural", "zh-CN-YunyangNeural"
GAP, STAGE = 0.5, 3.0
NARRATOR = re.compile(r"^(第|一共|现在|大家好|HSK|请大家|听力)")


def sha(voice, text):
    return hashlib.sha1(f"{voice}|{text}".encode("utf-8")).hexdigest()[:12]


def segments(lines, speaker=None, frame=False, last_is_question=False):
    """-> list of ('say', voice, text) or ('pause', seconds)."""
    out = []
    default = M if speaker == "m" else F
    for i, line in enumerate(lines):
        line = line.strip()
        if not line or line.startswith("★"):
            continue
        if re.fullmatch(r"（[^（）]*）", line):
            out.append(("pause", STAGE))
            continue
        if frame and line.startswith("例如："):
            out.append(("say", N, "例如"))
            line = line[3:]
        m = re.match(r"^(男|女|问)：(.*)$", line)
        if m:
            voice = {"男": M, "女": F, "问": N}[m.group(1)]
            text = m.group(2)
        elif frame:
            voice = N if NARRATOR.match(line) else F  # unlabeled example monologue: a woman reads it
            text = line
        elif last_is_question and i == len(lines) - 1:
            voice, text = N, line
        else:
            voice, text = default, line
        if text.strip():
            out.append(("say", voice, text.strip()))
    return out


async def record(voice, text, sem, proxy):
    path = LINES / f"{sha(voice, text)}.mp3"
    if path.exists() and path.stat().st_size > 0:
        return False
    async with sem:
        for attempt in range(3):
            try:
                await edge_tts.Communicate(text, voice, proxy=proxy).save(str(path))
                return True
            except Exception as e:
                if attempt == 2:
                    print(f"  failed: {text} ({e})")
                    path.unlink(missing_ok=True)
                await asyncio.sleep(1.5)
    return False


def silence(sec):
    path = LINES / f"_sil{int(sec * 1000)}.mp3"
    if not path.exists():
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono",
                        "-t", str(sec), "-ar", "24000", "-ac", "1", "-b:a", "48k", str(path)], check=True)
    return path


def duration(path):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                       capture_output=True, text=True)
    return float(r.stdout.strip() or 0)


def join(segs, out):
    files = []
    for s in segs:
        if files:
            files.append(silence(GAP))
        files.append(silence(s[1]) if s[0] == "pause" else LINES / f"{sha(s[1], s[2])}.mp3")
    lst = out.with_suffix(".txt")
    lst.write_text("".join(f"file '{p.as_posix()}'\n" for p in files), encoding="utf-8")
    try:
        subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(lst),
                        "-ar", "24000", "-ac", "1", "-b:a", "48k", str(out)], check=True)
    finally:
        lst.unlink(missing_ok=True)


async def paper(pid, force, sem, proxy):
    d = json.loads((HSK / f"{pid}.json").read_text(encoding="utf-8"))
    clips = {}  # name -> segments
    sc = d.get("script", {})
    if sc.get("intro"): clips["intro"] = segments(sc["intro"], frame=True)
    if sc.get("end") or sc.get("outro"): clips["end"] = segments(sc.get("end") or sc.get("outro"), frame=True)
    for p in d["parts"]:
        if not p["id"].startswith("L"): continue
        if sc.get("parts", {}).get(p["id"]): clips[f"P-{p['id']}"] = segments(sc["parts"][p["id"]], frame=True)
        for q in p["questions"]:
            segs = []
            if q.get("lead"):  # shared passage: the first question of the group reads lead-in + passage
                if q["n"] == q["shared"][0]:
                    segs += [("say", N, q["lead"])]
                    segs += segments([q["passage"]], q.get("speaker"))
                segs += [("say", N, f"第{q['n']}题")] + segments(q["transcript"], q.get("speaker"))
            else:
                segs = [("say", N, f"第{q['n']}题")] + segments(q["transcript"], q.get("speaker"), last_is_question="shared" in q)
            clips[str(q["n"])] = segs
    out = AUDIO / pid
    out.mkdir(parents=True, exist_ok=True)
    todo = {k: v for k, v in clips.items() if force or not (out / f"{k}.mp3").exists()}
    need = {(s[1], s[2]) for v in todo.values() for s in v if s[0] == "say"}
    await asyncio.gather(*(record(v, t, sem, proxy) for v, t in sorted(need)))
    made = total = 0
    for k, v in todo.items():
        if any(s[0] == "say" and not (LINES / f"{sha(s[1], s[2])}.mp3").exists() for s in v):
            print(f"  {pid}/{k}: missing lines, skipped")
            continue
        join(v, out / f"{k}.mp3")
        made += 1
    for k in clips:
        if (out / f"{k}.mp3").exists(): total += duration(out / f"{k}.mp3")
    print(f"{pid}: {made} clips made ({len(clips)} in all), {total:.0f} s")


async def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    force = "--force" in sys.argv
    ids = args or sorted(p.stem for p in HSK.glob("H*.json") if re.fullmatch(r"H\d+\.json", p.name))
    LINES.mkdir(parents=True, exist_ok=True)
    proxy = os.environ.get("HTTPS_PROXY") or None
    sem = asyncio.Semaphore(4)
    for pid in ids:
        await paper(pid, force, sem, proxy)


asyncio.run(main())
