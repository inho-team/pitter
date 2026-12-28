"""Prepare six reproducible speech requests and matching split inputs."""
from itertools import groupby
from pathlib import Path
import sys
import json

from audit import CORPUS, read, spoken, write


def prepare(root):
    for group, rows in groupby(read(CORPUS), lambda row: row["id"].split("-")[0]):
        folder = root / group
        folder.mkdir()
        batch = [dict(id=row["id"], narration=spoken(row)) for row in rows]
        request = dict(kind="speech", speaker="Sohee", seed=60217,
                       text=" ".join(line["narration"] for line in batch),
                       style="한 명의 성인 여성 화자가 부드럽고 또렷한 한국어로 읽습니다. 문장 사이에 짧게 쉬고, 대화에서는 감정을 자연스럽게 표현합니다.")
        (folder / "request.json").write_text(json.dumps(request, ensure_ascii=False, separators=(",", ":")), encoding="utf8")
        scene = dict(kind="title", lines=[line["id"] for line in batch], title=group)
        write(folder / "episode.json", dict(channel="example", format=dict(aspect="16:9", fps=30),
                                            lines=batch, scenes=[scene]))


if __name__ == "__main__":
    prepare(Path(sys.argv[1]))
