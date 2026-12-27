"""Summarize the independent post-split transcripts without revealing blind labels."""
from pathlib import Path
import sys

from audit import CORPUS, matched, normalize, read


def boundary(left, right):
    # Require a substantial exact overlap on both sides of the intended cut.
    if left["id"].split("-")[0] != right["id"].split("-")[0]:
        return False
    a, b = normalize(left["expected"]), normalize(right["expected"])
    x, y = normalize(left["heard"]), normalize(right["heard"])
    return any(y.startswith(a[-n:] + b[:3]) and not x.endswith(a[-n:])
               for n in range(4, len(a) + 1)) or any(
        x.endswith(a[-3:] + b[:n]) and not y.startswith(b[:n]) for n in range(4, len(b) + 1))


def compare(root):
    for name in ("mac0", "mac1", "sohee"):
        report = read(root / (name + ".json"))
        rows = report["checks"]
        for row, line in zip(rows, read(CORPUS), strict=True):
            if row["id"] != line["id"] or row["match"] != matched(line, row["heard"]):
                raise ValueError(f"Stale report for {name}")
        print(name, sum(row["match"] for row in rows), "/", len(rows))
        for one, two in zip(rows, rows[1:]):
            if boundary(one, two):
                print("Check cut:", one["id"], two["id"])


if __name__ == "__main__":
    compare(Path(sys.argv[1]))
