"""Create an offline, group-randomized listening test from verified PCM takes."""
from pathlib import Path
import re
import secrets
import subprocess
import sys

from audit import CORPUS, HERE, digest, read, sources, spoken, write


def measure(path):
    log = subprocess.run(["ffmpeg", "-nostdin", "-hide_banner", "-i", path,
                          "-af", "ebur128=peak=true", "-f", "null", "-"],
                         check=True, capture_output=True, text=True).stderr.split("Summary:")[-1]
    return tuple(float(re.search(field + r":\s*(-?[0-9.]+)", log)[1]) for field in ("I", "Peak"))


def render(source, target, expected):
    if digest(source.read_bytes()) != expected:
        raise ValueError(f"Stale audit for {source}")
    level, peak = measure(source)
    gain = -23 - level
    if peak + gain > -1:
        raise ValueError(f"Insufficient headroom for {source}")
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-i", source, "-map_metadata", "-1",
                    "-af", f"volume={gain}dB", "-c:a", "pcm_s16le", target], check=True)
    level, peak = measure(target)
    if abs(level + 23) > 0.5 or peak > -1 or digest(source.read_bytes()) != expected:
        raise ValueError(f"Check {source}: {level}, {peak}")
    return dict(lufs=level, peak=peak, original=expected, sha256=digest(target.read_bytes()))


def candidate(folder, report, remote=False):
    paths = sources(folder, remote)
    checks = read(report)["checks"]
    if [(c["id"], c["expected"]) for c in checks] != [(l["id"], spoken(l)) for l in read(CORPUS)]:
        raise ValueError(f"Stale corpus for {report}")
    return {c["id"]: (paths[c["id"]], c["sha256"]) for c in checks}


def build(root):
    voices = {entry["voice"]: candidate(Path(entry["audioDir"]), root / f"mac{i}.json")
              for i, entry in enumerate(read(root / "mac/results.json")["summary"])}
    voices["Sohee"] = candidate(root, root / "sohee.json", True)
    if len(voices) != 3:
        raise ValueError("Expected three distinct candidates")
    out = root / "blind"
    out.mkdir()
    session = secrets.token_hex(12)
    key = {}
    names = list(voices)
    for line in read(CORPUS):
        uid = line["id"]
        if uid.endswith("-1"):
            secrets.SystemRandom().shuffle(names)
        for label, name in zip("ABC", names):
            path, sha = voices[name][uid]
            file = uid + "-" + label
            key[file] = dict(voice=name, **render(path, out / (file + ".wav"), sha))
    write(root / "key.json", dict(session=session, clips=key))
    (out / "index.html").write_text(page(session), encoding="utf8")


def page(session, focus=None):
    import json
    if not re.fullmatch(r"[a-f0-9]{24}", session):
        raise ValueError("Invalid listening session")
    rows = [[l["id"], l["narration"]] for l in read(CORPUS)]
    html = (HERE / "review.html").read_text(encoding="utf8").replace("SESSION_ID", session)
    return html.replace("FOCUS_IDS", json.dumps(focus or [])).replace("CORPUS_ROWS", json.dumps(rows).replace("<", r"\u003c"))


if __name__ == "__main__":
    build(Path(sys.argv[1]))
