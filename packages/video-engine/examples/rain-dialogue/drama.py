"""Build or re-cut the three speech-driven close-ups from local Pitter job receipts."""
import argparse
import hashlib
import json
import math
from pathlib import Path
import shutil
import subprocess
import tempfile
import wave

LINES = {"n03": "C01", "n04": "C02", "n05": "C01"}
DIRECTION = {
    "n03": "She quietly expresses disbelief, slightly raising her brows.",
    "n05": "Her eyes widen with concern as she asks a worried question.",
}


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def save(path, obj):
    with path.open("x", encoding="utf8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=2)


def key(obj):
    raw = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()
    return hashlib.sha256(raw).hexdigest()


def direction(line):
    if line == "n04":
        return ("A live-action close-up of the young adult Korean man in his wet slate blue rain jacket. "
                "He speaks softly to his sister off-screen to the left, lips articulating naturally, worried eyes staying on her. "
                "Raindrops on glass. Static camera, cinematic dusk lighting.")
    return ("Cinematic live-action close-up. An adult Korean woman with a short bob and olive rain jacket speaks to her brother off-screen to the right. "
            + DIRECTION[line] + " Natural lip movement, same face, eyes remain directed to the right. Rain on glass, soft amber backlight. Locked camera.")


def steady_direction(line):
    actor = ("A Korean man in a slate blue rain jacket, looking steadily to screen left at his sister."
             if line == "n04" else
             "A Korean woman in an olive jacket and cream sweater, short straight dark bob, looking steadily to screen right at her brother.")
    cue = {"n03": "Quiet disbelief, one subtle eyebrow lift.",
           "n04": "He answers gently with a short pause between phrases.",
           "n05": "She asks a serious question with quiet worry in her eyes, brow slightly drawn together."}[line]
    return ("Single locked-off live-action shot, same composition as the portrait. " + actor + " " + cue +
            " Speaks Korean in sync with the voice. Precise small jaw and lip movements, lips meet between syllables, "
            "relaxed closed lips during pauses. Face stays sharp, same head angle, shoulders still, hands rest below the frame throughout. "
            "Rain on glass. Constant soft amber rim light.")


CALM = (
    'A steady quiet shoulder-up portrait of the same woman wearing the olive raincoat. Still head, relaxed '
    'eyebrows. Her gaze stays level to screen right. She speaks Korean softly and clearly. Only the lips and '
    'jaw move precisely with her speech. The lips close during the pause. Restrained expression. Fixed '
    'framing. Soft dusk light and rain on the glass.'
)


def request(root, line, steady=False, calm=False):
    receipt = read(root / f"{line}-voice.json")
    preset = root / f"{line}-style.json"
    if not preset.exists():
        preset = Path(__file__).with_name("drama-brother.json" if line == "n04" else "sister.json")
    style = read(preset)
    sentence = read(Path(__file__).with_name("story.json"))["shots"][int(line[1:]) - 1]["narration"]
    spoken = "우리, 데리러… 나오셨나 봐." if line == "n04" else sentence
    source = dict(kind="speech", speaker=style["speaker"], seed=style["seed"], text=spoken, style=style["style"])
    if receipt["key"] != key(source):
        raise ValueError(f"{line}: wrong speech request for this line")
    wav = root / f"{line}.wav"
    if sha(wav) != receipt["sha256"]:
        raise ValueError(f"{line}: WAV changed since synthesis")
    with wave.open(str(wav)) as src:
        if (src.getframerate(), src.getnchannels(), src.getsampwidth()) != (48000, 1, 2):
            raise ValueError("Expected 48 kHz mono PCM16")
        duration = src.getnframes() / 48000
    frames = max(17, 1 + 4 * math.ceil((duration * 16 - 1) / 4))
    if frames > 81:
        raise ValueError(f"{line}: split this line into shorter takes")
    result = dict(kind="dialogue", portrait=sha(root / (LINES[line] + ".jpg")), speech=receipt["key"],
                flacSha256=receipt["flacSha256"], frames=frames, motion=direction(line),
                seed={"n03": 304572, "n04": 304569, "n05": 304574}[line])
    if calm:
        if line == "n04" or steady:
            raise ValueError("Use calm for the two sister shots only")
        result.update(motion=CALM, seed=381276, decode="preroll", steps=20)
    elif steady:
        result.update(motion=steady_direction(line), decode="preroll", steps=20)
    return result


def bind(root, line, dest, trim):
    expected = request(root, line)
    shot = read(root / f"{line}.json")
    for field in ("motion", "seed"):
        expected[field] = shot[field]
    for field in ("decode", "steps", "resolution"):
        if field in shot:
            expected[field] = shot[field]
    video = root / f"{line}.mp4"
    receipt = read(root / f"{line}-result.json")
    if shot != expected or key(expected) != receipt["key"] or sha(video) != receipt["sha256"]:
        raise ValueError(f"{line}: regenerate this shot for the selected voice, portrait and direction")
    info = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_streams", "-of", "json", video]))
    streams = info["streams"]
    if len(streams) != 1 or streams[0]["codec_type"] != "video" or int(streams[0]["nb_frames"]) != shot["frames"] or streams[0]["avg_frame_rate"] != "16/1":
        raise ValueError(f"{line}: expected a silent 16 fps clip with the requested frame count")
    if f'{streams[0]["width"]}x{streams[0]["height"]}' != shot.get("resolution", "512x288"):
        raise ValueError(f"{line}: resolution differs from the selected request")
    with wave.open(str(root / f"{line}.wav")) as src:
        samples = src.getnframes() if trim is None else round(trim * 48000)
        if not 0 < samples <= src.getnframes():
            raise ValueError("Trim must be within the take")
        with wave.open(str(dest / "audio" / f"{line}.wav"), "wb") as target:
            target.setparams(src.getparams())
            target.writeframes(src.readframes(samples))
    shutil.copyfile(video, dest / video.name)
    if sha(dest / video.name) != receipt["sha256"] or sha(root / f"{line}.wav") != read(root / f"{line}-voice.json")["sha256"]:
        raise ValueError(f"{line}: dialogue input changed during assembly")
    return {"kind": "footage", "clip": video.name, "lines": [line], "in": 0, "out": samples / 48000,
            "rights": "가상 인물과 합성 음성으로 만든 내부 시험본입니다. 공개 이용 범위는 확인하지 않았습니다."}


def sync_points(root, line, entry):
    if (sha(root / f"{line}.mp4") != entry["video"]
            or sha(root / f"{line}.wav") != entry["audio"]):
        raise ValueError(f"{line}: sync points belong to a different take")
    return entry["points"]


def assemble(root, output, trim, sync=None):
    if sync is None:
        sync = {}
    if not isinstance(sync, dict) or set(sync) - set(LINES):
        raise ValueError("Expected sync points keyed by dialogue line")
    if trim is not None and "n03" in sync:
        raise ValueError("Do not reuse sync points with a shortened take")
    if output.exists():
        raise FileExistsError(output)
    script = read(Path(__file__).with_name("story.json"))["shots"]
    lines = [{"id": line, "speaker": "sp" + actor[1:], "narration": script[int(line[1:]) - 1]["narration"]}
             for line, actor in LINES.items()]
    with tempfile.TemporaryDirectory(dir=output.parent) as stage:
        dest = Path(stage) / "edit"
        (dest / "audio").mkdir(parents=True)
        scenes = [bind(root, line, dest, trim if line == "n03" else None) for line in LINES]
        for line, scene in zip(LINES, scenes):
            scene["dialogue_audio_sha256"] = sha(dest / "audio" / (line + ".wav"))
            scene["composition_sha256"] = sha(dest / scene["clip"])
            if line in sync:
                scene["sync_points"] = sync_points(root, line, sync[line])
        save(dest / "episode.json", dict(channel="example", format=dict(aspect="16:9", fps=30),
                                         timing=dict(lead_in=0, outro=0), lines=lines, scenes=scenes,
                                         speakers={"sp01": {"name": "누나"}, "sp02": {"name": "동생"}}))
        dest.rename(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--shot", choices=LINES)
    mode.add_argument("--edit", type=Path)
    parser.add_argument("--trim-n03", type=float)
    style = parser.add_mutually_exclusive_group()
    style.add_argument("--calm", action="store_true", help="Use matching sister direction and seed for both close-ups")
    style.add_argument("--steady", action="store_true", help="Direct restrained movement with the 20-step preroll decoder")
    parser.add_argument("--sync", type=Path, help="Reviewed picture timing points for this exact edit")
    parser.add_argument("--high", action="store_true", help="Generate 768x432 with at most 49 frames")
    args = parser.parse_args()
    if args.high and not args.shot:
        parser.error("--high applies only to --shot")
    if args.sync and not args.edit:
        parser.error("--sync applies only to --edit")
    if args.calm and args.shot not in ("n03", "n05"):
        parser.error("--calm applies only to --shot n03 or n05")
    if args.steady and not args.shot:
        parser.error("--steady applies only to --shot")
    if args.shot:
        shot = request(args.root, args.shot, args.steady, args.calm)
        if args.high:
            if shot["frames"] > 49:
                parser.error("Split this take into at most 49 frames per shot")
            shot["resolution"] = "768x432"
        save(args.root / f"{args.shot}.json", shot)
    else:
        assemble(args.root, args.edit, args.trim_n03, read(args.sync) if args.sync else None)
