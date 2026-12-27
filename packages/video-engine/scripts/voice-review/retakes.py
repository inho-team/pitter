"""Compare isolated speech retakes against the original 30-line speaker profile."""
import argparse
from pathlib import Path
from tempfile import TemporaryDirectory
import wave

from audit import CORPUS, MODEL, digest, matched, profile, read, sources, spoken, transcribe, write


def check_line(report, uid):
    return next((r for r in report["lines"] if r["id"] == uid), dict(id=uid, verdict="UNMEASURED"))


def compare(root, uid, candidates):
    lines = read(CORPUS)
    line = next(l for l in lines if l["id"] == uid)
    paths = sources(root, True)
    original = read(root / "sohee.json")["checks"]
    if [(l["id"], spoken(l), digest(paths[l["id"]].read_bytes())) for l in lines] != [
            (c["id"], c["expected"], c["sha256"]) for c in original]:
        raise ValueError("Original audit no longer matches the recordings")
    takes = {"original": paths[uid]}
    for i, path in enumerate(candidates):
        receipt = read(path.with_name(path.stem + "-receipt.json"))
        request = read(path.with_suffix(".json"))
        if (request["speaker"] != "Sohee" or request["text"] != spoken(line)
                or receipt["sha256"] != digest(path.read_bytes())):
            raise ValueError(f"Check speaker, text and receipt for {path}")
        takes[f"take{i+1}"] = path
    hashes = {k: digest(path.read_bytes()) for k, path in takes.items()}
    with TemporaryDirectory() as tmp:
        heard = transcribe(takes, Path(tmp), MODEL)
    results = []
    for key, path in takes.items():
        with wave.open(str(path)) as wav:
            if (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) != (48000, 1, 2):
                raise ValueError(path)
            duration = wav.getnframes() / 48000
        with TemporaryDirectory() as tmp:
            report = profile(Path(tmp), lines, {**paths, uid: path})
        row = check_line(report, uid)
        if hashes[key] != digest(path.read_bytes()):
            raise ValueError(f"Changed during analysis: {path}")
        results.append(dict(file=path.name, sha256=hashes[key], seconds=duration, heard=heard[key],
                            match=matched(line, heard[key]), voice=row, overall=report["verdict"]))
    return dict(id=uid, expected=spoken(line), model=MODEL.name, takes=results)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("root", type=Path)
    parser.add_argument("uid")
    parser.add_argument("candidates", type=Path, nargs="+")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    write(args.out, compare(args.root, args.uid, args.candidates))
