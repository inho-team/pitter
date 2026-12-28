"""Verify the blind set, prepare a focused first pass, and score one listener."""
import argparse
import json
from pathlib import Path
from statistics import mean

from audit import CORPUS, digest, read, spoken, write
from blind import page


def priority(uid, differences, warning):
    return warning or differences >= 2 or (uid.startswith("numbers-") and differences > 0)


def verify(root, key):
    lines = read(CORPUS)
    clips = key["clips"]
    if set(clips) != {l["id"] + "-" + c for l in lines for c in "ABC"}:
        raise ValueError("Unexpected clip set")
    voices = [m["voice"] for m in read(root / "mac/results.json")["summary"]] + ["Sohee"]
    if len(set(voices)) != 3 or len(voices) != 3:
        raise ValueError("Expected three different voices")
    checks, warnings = {}, set()
    for voice, file in zip(voices, ["mac0", "mac1", "sohee"]):
        audit = read(root / (file + ".json"))
        checks[voice] = {c["id"]: c for c in audit["checks"]}
        warnings.update(c["id"] for c in audit["voice"]["lines"] if c["verdict"] != "PASS")
    focus = []
    for line in lines:
        uid = line["id"]
        differences = 0
        if {clips[uid + "-" + c]["voice"] for c in "ABC"} != set(voices):
            raise ValueError("Repeated candidate: " + uid)
        for label in "ABC":
            name = uid + "-" + label
            clip = clips[name]
            check = checks[clip["voice"]][uid]
            if check["expected"] != spoken(line) or check["sha256"] != clip["original"]:
                raise ValueError("Stale transcript: " + name)
            if digest((root / "blind" / (name + ".wav")).read_bytes()) != clip["sha256"]:
                raise ValueError("Stale recording: " + name)
            differences += not check["match"]
        if priority(uid, differences, uid in warnings):
            focus.append(uid)
    return focus


def stats(rows):
    def average(field):
        return round(mean(int(r[field]) for r in rows), 2) if rows else None
    return dict(count=len(rows), natural=average("natural"), consistent=average("consistent"),
                misread=sum(r["error"] == "있음" for r in rows),
                deferred=sum(r["error"] == "판단 보류" for r in rows))


def summarize(key, ballot):
    if not key["session"] or ballot.get("session") != key["session"]:
        raise ValueError("Wrong listening session")
    raw = ballot["ratings"]
    fields = dict(natural=list("12345"), consistent=list("12345"), error=["있음", "없음", "판단 보류"], note=None)
    clips = key["clips"]
    if not isinstance(raw, dict) or set(raw) - {name + "-" + field for name in clips for field in fields}:
        raise ValueError("Unknown rating key")
    rows, notes = {}, []
    for name, clip in clips.items():
        uid, label = name.rsplit("-", 1)
        row = {f: raw.get(name + "-" + f, "") for f in fields}
        for f, choices in fields.items():
            if not isinstance(row[f], str) or (choices and row[f] and row[f] not in choices):
                raise ValueError("Invalid rating: " + name + "-" + f)
        if row["note"] or row["error"] in ("있음", "판단 보류"):
            notes.append(dict(id=uid, label=label, voice=clip["voice"], error=row["error"], note=row["note"]))
        group = rows.setdefault(uid, {})
        if row["natural"] and row["consistent"] and row["error"]:
            group[clip["voice"]] = row
    paired = [uid for uid, group in rows.items() if len(group) == 3]
    voices = sorted({v["voice"] for v in clips.values()})

    def scores(ids):
        return {voice: stats([rows[uid][voice] for uid in ids]) for voice in voices}

    groups = {group: scores([uid for uid in paired if uid.startswith(group + "-")])
              for group in sorted({uid.split("-")[0] for uid in rows})}
    return dict(session=key["session"], paired=paired, pending=[uid for uid in rows if uid not in paired],
                voices=scores(paired), groups=groups, review=notes)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("--ratings", type=Path)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    key = read(args.root / "key.json")
    focus = verify(args.root, key)
    if args.ratings:
        write(args.out, summarize(key, read(args.ratings)))
    else:
        if args.out.parent.resolve() != (args.root / "blind").resolve() or args.out.suffix != ".html":
            parser.error("Write the listening page to blind/<name>.html")
        with args.out.open("x", encoding="utf8") as out:
            out.write(page(key["session"], focus))
        print(json.dumps(focus))
