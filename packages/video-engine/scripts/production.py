"""Install and run the optional private production tools without a live source checkout."""

import argparse
import os
from pathlib import Path
import subprocess
import sys
import tarfile
import tempfile

REVISION = "1157b62541990bcde92509c8131cffd143273358"
ROOT = Path(__file__).resolve().parents[1] / "out" / "production"
ENGINE = ROOT / "engine"
BINARY = ENGINE / "target" / "release" / "vengine"


# Export only the pinned production inputs from repository into a fresh local directory.
def install(repository: Path) -> None:
    if ROOT.exists():
        raise SystemExit(f"Already installed at {ROOT}. Use build to recompile.")
    ROOT.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT.parent) as tmp:
        stage = Path(tmp) / "production"
        stage.mkdir(mode=0o700)
        with tempfile.TemporaryFile() as archive:
            subprocess.run(
                [
                    "git",
                    "-C",
                    str(repository.resolve()),
                    "archive",
                    REVISION,
                    "engine",
                    "scripts",
                    "console/server",
                    "skills/video-*",
                    "*/pd.md",
                    "*/tts.md",
                    "*/AGENTS.md",
                    "AGENTS.md",
                    "docs",
                    "Makefile",
                ],
                stdout=archive,
                check=True,
                env={**os.environ, "GIT_LFS_SKIP_SMUDGE": "0"},
            )
            archive.seek(0)
            with tarfile.open(fileobj=archive) as source:
                source.extractall(stage, filter="data")
        for path in stage.rglob("*"):
            if path.is_symlink():
                if not path.resolve(strict=True).is_relative_to(stage.resolve()):
                    raise SystemExit(f"External dependency: {path.relative_to(stage)}")
            elif path.is_file() and path.stat().st_size < 1024:
                if path.read_bytes().startswith(
                    b"version https://git-lfs.github.com/spec/v1"
                ):
                    raise SystemExit(
                        f"Missing Git LFS content: {path.relative_to(stage)}"
                    )
        (stage / "REVISION").write_text(REVISION + "\n")
        stage.rename(ROOT)


# Run the requested production action with paths rooted in this independent installation.
def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("install").add_argument("repository", type=Path)
    commands.add_parser("build").add_argument("--model3d", action="store_true")
    for name in ("pipeline", "engine", "v3d"):
        commands.add_parser(name, add_help=False)
    if len(sys.argv) > 1 and sys.argv[1] in ("pipeline", "engine", "v3d"):
        args = parser.parse_args(sys.argv[1:2])
        args.args = sys.argv[2:]
    else:
        args = parser.parse_args()
    if args.action == "install":
        install(args.repository)
        return
    if not ROOT.is_dir() or (ROOT / "REVISION").read_text().strip() != REVISION:
        parser.error("Install the pinned production tools first.")
    if args.action == "build":
        flags = ["--features", "model3d"] if args.model3d else []
        build = [
            "cargo",
            "build",
            "--release",
            "--locked",
            "-j",
            "2",
            "--target-dir",
            "target",
        ]
        subprocess.run([*build, "-p", "vengine-cli", *flags], cwd=ENGINE, check=True)
        if args.model3d:
            subprocess.run(
                [
                    *build,
                    "-p",
                    "vengine-3d",
                    "--features",
                    "native",
                    "--bin",
                    "vengine-shards",
                ],
                cwd=ENGINE,
                check=True,
            )
        return
    os.environ.setdefault("VENGINE_CATALOG", str(ENGINE / "catalog"))
    v3d = ENGINE / "ops/model3d/v3d/v3d"
    os.environ.setdefault("V3D_BIN", str(v3d))
    os.environ.setdefault("VENGINE_SHARDS_BIN", str(BINARY.with_name("vengine-shards")))
    if args.action == "v3d":
        os.execv(v3d, [str(v3d), *args.args])
    if args.action == "pipeline":
        os.execv(
            sys.executable,
            [sys.executable, str(ROOT / "scripts/pipeline.py"), *args.args],
        )
    if not BINARY.exists():
        parser.error("Run build before using the production engine.")
    os.execv(BINARY, [str(BINARY), *args.args])


if __name__ == "__main__":
    main()
