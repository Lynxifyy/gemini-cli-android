#!/usr/bin/env python3
"""Rustbucket companion CLI.

Rust does the local analysis. Python handles HTTPS skill imports and provides a
small fallback search when the Rust binary is not on the machine.
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path

VERSION = "0.2.0"
ALLOWED_HOSTS = {"raw.githubusercontent.com", "gist.githubusercontent.com"}
MAX_BYTES = 1024 * 1024
TEXT_EXT = {
    ".rs",
    ".kt",
    ".kts",
    ".java",
    ".js",
    ".mjs",
    ".cjs",
    ".ts",
    ".tsx",
    ".py",
    ".go",
    ".c",
    ".h",
    ".cc",
    ".cpp",
    ".hpp",
    ".cs",
    ".swift",
    ".rb",
    ".php",
    ".sh",
    ".json",
    ".md",
    ".xml",
    ".gradle",
    ".toml",
    ".yml",
    ".yaml",
    ".html",
    ".css",
    ".sql",
}


def workspace(value: str | None) -> Path:
    return Path(value or os.environ.get("AGENT_CWD") or ".").resolve()


def rust_binary() -> str | None:
    explicit = os.environ.get("RUSTBUCKET_BIN")
    if explicit and Path(explicit).is_file():
        return explicit
    here = Path(__file__).resolve()
    candidates = [
        here.parents[2] / "rustbucket" / "target" / "release" / "rustbucket",
        here.parents[1] / "rustbucket" / "target" / "release" / "rustbucket",
    ]
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    return shutil.which("rustbucket")


def normalize_url(value: str) -> str:
    parsed = urllib.parse.urlparse(value.strip())
    if parsed.scheme != "https":
        raise SystemExit("skill-import requires an https URL")
    host = parsed.hostname or ""
    if host in {"localhost", "127.0.0.1", "0.0.0.0"} or host.endswith(".local"):
        raise SystemExit("skill-import cannot target a local address")
    if host == "github.com" and "/blob/" in parsed.path:
        parsed = parsed._replace(
            netloc="raw.githubusercontent.com",
            path=parsed.path.replace("/blob/", "/", 1),
        )
        host = parsed.hostname or ""
    if host not in ALLOWED_HOSTS:
        raise SystemExit("use a raw GitHub URL (raw.githubusercontent.com)")
    return urllib.parse.urlunparse(parsed)



class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        normalize_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def download(url: str) -> str:
    request = urllib.request.Request(
        url, headers={"User-Agent": "Rustbucket-Python skill importer"}
    )
    opener = urllib.request.build_opener(SafeRedirect)
    with opener.open(request, timeout=20) as response:
        normalize_url(response.geturl())
        if response.status != 200:
            raise SystemExit(f"download failed with HTTP {response.status}")
        body = response.read(MAX_BYTES + 1)
    if len(body) > MAX_BYTES:
        raise SystemExit("skill file is larger than 1 MB")
    text = body.decode("utf-8", errors="replace")
    if not text.strip():
        raise SystemExit("skill file is empty")
    return text


def skill_name(body: str, url: str) -> str:
    frontmatter = re.search(
        r"^---\s*\n[\s\S]*?\bname:\s*[\"']?([A-Za-z0-9._-]+)[\"']?",
        body,
        re.MULTILINE,
    )
    heading = re.search(r"^#\s+([A-Za-z0-9._ -]{2,80})$", body, re.MULTILINE)
    raw = (
        (frontmatter.group(1) if frontmatter else None)
        or (heading.group(1) if heading else None)
        or Path(urllib.parse.urlparse(url).path).name
        or "skill"
    )
    name = re.sub(r"[^a-z0-9]+", "-", raw.lower().removesuffix(".md")).strip("-")
    return name[:64] or "skill"


def skill_dirs(root: Path) -> list[Path]:
    base = root / ".agents" / "skills"
    if not base.is_dir():
        return []
    return sorted(
        [item for item in base.iterdir() if (item / "SKILL.md").is_file()],
        key=lambda item: item.name,
    )


def cmd_skills(args: argparse.Namespace) -> int:
    root = workspace(args.workspace)
    values = [
        {
            "name": item.name,
            "path": str((item / "SKILL.md").relative_to(root)),
            "bytes": (item / "SKILL.md").stat().st_size,
        }
        for item in skill_dirs(root)
    ]
    if args.json:
        print(json.dumps(values))
    elif not values:
        print("Rustbucket skills: none imported.")
    else:
        for value in values:
            print(f"{value['name']} ({value['bytes']} bytes) {value['path']}")
    return 0


def cmd_skill(args: argparse.Namespace) -> int:
    root = workspace(args.workspace)
    file = root / ".agents" / "skills" / args.name / "SKILL.md"
    if not file.is_file():
        print(f"skill not found: {args.name}", file=sys.stderr)
        return 1
    body = file.read_text(encoding="utf-8")
    if args.json:
        print(json.dumps({"name": args.name, "body": body}))
    else:
        print(body)
    return 0


def cmd_import(args: argparse.Namespace) -> int:
    root = workspace(args.workspace)
    url = normalize_url(args.url)
    body = download(url)
    name = skill_name(body, url)
    target = root / ".agents" / "skills" / name
    target.mkdir(parents=True, exist_ok=True)
    (target / "SKILL.md").write_text(body, encoding="utf-8")
    (target / "source.json").write_text(
        json.dumps(
            {
                "url": url,
                "importedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
            },
            indent=2,
        ),
        encoding="utf-8",
    )
    print(f"Imported {name} to {target / 'SKILL.md'}")
    return 0


def fallback_search(root: Path, task: str, limit: int = 20) -> int:
    terms = [term for term in re.findall(r"[a-z0-9_$]{3,}", task.lower())]
    hits: list[tuple[int, str, int, str]] = []
    for path in root.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in TEXT_EXT:
            continue
        if any(
            part in {".git", "node_modules", "target", "build", ".gradle"}
            for part in path.parts
        ):
            continue
        try:
            lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            continue
        for number, line in enumerate(lines, 1):
            lower = line.lower()
            score = sum(1 for term in terms if term in lower)
            if score:
                hits.append(
                    (score, str(path.relative_to(root)), number, line.strip()[:240])
                )
    hits.sort(key=lambda item: (-item[0], item[1], item[2]))
    if not hits:
        print(
            "Rustbucket Python fallback found no matches. Install the Rust binary for the full brain."
        )
        return 1
    for _score, path, number, line in hits[:limit]:
        print(f"{path}:{number}: {line}")
    print(f"\n{len(hits)} match(es). Install the Rust binary for planning, AST, and review.")
    return 0


def cmd_ask(args: argparse.Namespace) -> int:
    root = workspace(args.workspace)
    binary = rust_binary()
    if binary:
        command = [binary, "brain", "--task", args.task, "--workspace", str(root)]
        if args.json:
            command.append("--json")
        return subprocess.call(command)
    print("Rust binary not found; using the Python fallback search.\n", file=sys.stderr)
    return fallback_search(root, args.task)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="rustbucket", description="Rustbucket local coding CLI"
    )
    parser.add_argument("--workspace", default=None)
    parser.add_argument("--version", action="version", version=f"rustbucket {VERSION}")
    sub = parser.add_subparsers(dest="command", required=True)

    ask = sub.add_parser("ask", help="ask the Rust local brain")
    ask.add_argument("--task", required=True)
    ask.add_argument("--json", action="store_true")
    ask.add_argument("--workspace", default=argparse.SUPPRESS)
    ask.set_defaults(func=cmd_ask)

    skills = sub.add_parser("skills", help="list imported Agent Skills")
    skills.add_argument("--json", action="store_true")
    skills.add_argument("--workspace", default=argparse.SUPPRESS)
    skills.set_defaults(func=cmd_skills)

    skill = sub.add_parser("skill", help="print one imported skill")
    skill.add_argument("--name", required=True)
    skill.add_argument("--json", action="store_true")
    skill.add_argument("--workspace", default=argparse.SUPPRESS)
    skill.set_defaults(func=cmd_skill)

    imp = sub.add_parser("skill-import", help="import a raw GitHub SKILL.md")
    imp.add_argument("--url", required=True)
    imp.add_argument("--workspace", default=argparse.SUPPRESS)
    imp.set_defaults(func=cmd_import)
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
