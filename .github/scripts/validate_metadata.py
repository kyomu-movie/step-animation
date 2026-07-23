#!/usr/bin/env python3
"""Validate repository metadata and the public review allowlist with stdlib only."""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
PLUGIN_ROOT = ROOT / "plugins" / "step-animation"
SKILL_ROOT = PLUGIN_ROOT / "skills" / "step-video"
PUBLIC_SECRET_PATTERNS = (
    ("private-key marker", re.compile(r"-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----", re.I)),
    ("GitHub token", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{30,255}|github_pat_[A-Za-z0-9_]{40,255})\b")),
    ("OpenAI API key", re.compile(r"\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}\b")),
    ("AWS access key", re.compile(r"\b(?:AKIA|ASIA|AIDA|AROA|AIPA|ANPA|ANVA|ASCA)[A-Z0-9]{16}\b")),
    ("AWS secret access key", re.compile(r"\baws_secret_access_key\b\s*[:=]\s*[\"']?[A-Za-z0-9/+]{40}={0,2}", re.I)),
    ("email address", re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,63}\b", re.I)),
)


def fail(message: str) -> None:
    raise SystemExit(f"metadata validation failed: {message}")


def read_json(path: Path) -> object:
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        fail(f"{path.relative_to(ROOT)}: {error}")


def require(condition: bool, message: str) -> None:
    if not condition:
        fail(message)


def validate_public_text(path: Path) -> None:
    text = path.read_text(encoding="utf-8")
    for finding, pattern in PUBLIC_SECRET_PATTERNS:
        require(not pattern.search(text), f"{path.relative_to(ROOT)} contains a {finding}")


def validate_plugin() -> None:
    manifest = read_json(PLUGIN_ROOT / ".codex-plugin" / "plugin.json")
    require(isinstance(manifest, dict), "plugin.json must be an object")
    assert isinstance(manifest, dict)
    require(manifest.get("name") == PLUGIN_ROOT.name, "plugin name must match its folder")
    require(bool(re.fullmatch(r"\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?", str(manifest.get("version", "")))), "plugin version must be semver")
    require(isinstance(manifest.get("description"), str) and bool(manifest["description"].strip()), "plugin description is required")
    require(isinstance(manifest.get("author"), dict) and manifest["author"].get("name") == "kyomu-movie", "plugin author must be kyomu-movie")
    require(manifest.get("repository") == "https://github.com/kyomu-movie/step-animation", "plugin repository URL is incorrect")
    require(manifest.get("skills") == "./skills/", "plugin skills path is incorrect")
    interface = manifest.get("interface")
    require(isinstance(interface, dict), "plugin interface is required")
    assert isinstance(interface, dict)
    for key in ("displayName", "shortDescription", "longDescription", "developerName", "category", "defaultPrompt"):
        require(bool(interface.get(key)), f"plugin interface.{key} is required")
    require("[TODO:" not in json.dumps(manifest), "plugin manifest contains a TODO placeholder")


def validate_marketplace() -> None:
    marketplace = read_json(ROOT / ".agents" / "plugins" / "marketplace.json")
    require(isinstance(marketplace, dict), "marketplace.json must be an object")
    assert isinstance(marketplace, dict)
    require(marketplace.get("name") == "kyomu-movie", "marketplace name must be kyomu-movie")
    require(marketplace.get("interface") == {"displayName": "Kyomu Movie Tools"}, "marketplace display name is incorrect")
    plugins = marketplace.get("plugins")
    require(isinstance(plugins, list) and len(plugins) == 1, "marketplace must contain one plugin")
    entry = plugins[0]
    require(isinstance(entry, dict) and entry.get("name") == "step-animation", "marketplace plugin name is incorrect")
    assert isinstance(entry, dict)
    require(entry.get("source") == {"source": "local", "path": "./plugins/step-animation"}, "marketplace source is incorrect")
    require(entry.get("policy") == {"installation": "AVAILABLE", "authentication": "ON_INSTALL"}, "marketplace policy is incomplete")
    require(bool(entry.get("category")), "marketplace category is required")


def validate_skill() -> None:
    skill_path = SKILL_ROOT / "SKILL.md"
    text = skill_path.read_text(encoding="utf-8")
    parts = text.split("---", 2)
    require(len(parts) == 3 and not parts[0].strip(), "SKILL.md frontmatter is malformed")
    fields: dict[str, str] = {}
    for line in parts[1].strip().splitlines():
        key, separator, value = line.partition(":")
        require(bool(separator), f"invalid skill frontmatter line: {line}")
        fields[key.strip()] = value.strip()
    require(set(fields) == {"name", "description"}, "skill frontmatter may contain only name and description")
    require(fields["name"] == SKILL_ROOT.name, "skill name must match its folder")
    require(len(fields["description"]) >= 40, "skill description is not informative")
    require("[TODO:" not in text, "skill contains a TODO placeholder")
    openai_yaml = (SKILL_ROOT / "agents" / "openai.yaml").read_text(encoding="utf-8")
    require("$step-video" in openai_yaml, "skill default prompt must name $step-video")
    manifest = read_json(PLUGIN_ROOT / ".codex-plugin" / "plugin.json")
    assert isinstance(manifest, dict)
    version = str(manifest["version"])
    require(f"Installed plugin build: `{version}`" in text, "skill must declare its installed plugin build")
    require(f"--plugin-version {version}" in text, "skill must pass its installed build to codex:new")


def validate_repository_policy() -> None:
    require((ROOT / "items" / "黒板.png").is_file(), "required background items/黒板.png is missing")
    for directory in ("approved", "candidates", "successes"):
        require((ROOT / "learning_rule" / directory).is_dir(), f"learning_rule/{directory} is missing")
    attributes = (ROOT / ".gitattributes").read_text(encoding="utf-8")
    require("*.mp4 filter=lfs" in attributes, "MP4 files must use Git LFS")
    ignored = (ROOT / ".gitignore").read_text(encoding="utf-8")
    require("/export/" in ignored and "/private/" in ignored, "private working roots must be ignored")
    require("/items/" not in ignored, "the required background may not be ignored")


def validate_review_packages() -> None:
    review_root = ROOT / "review-packages"
    if not review_root.exists():
        return
    forbidden_keys = {"label", "script", "sourceasset", "asset", "elementid", "path"}
    for package in review_root.iterdir():
        require(package.is_dir(), f"unexpected file in review-packages: {package.name}")
        match = re.fullmatch(r"(\d{6}_\d{2})-([A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?)", package.name)
        require(match is not None, f"invalid review package name: {package.name}")
        assert match is not None
        project_id = match.group(1)
        allowed = {f"{project_id}.mp4", "animation-summary.json", "review-request.md"}
        actual = {entry.name for entry in package.iterdir() if entry.is_file()}
        require(actual == allowed, f"{package.name} must contain exactly the three public artifacts")
        summary = read_json(package / "animation-summary.json")
        validate_public_text(package / "animation-summary.json")
        validate_public_text(package / "review-request.md")
        require(isinstance(summary, dict), f"{package.name}/animation-summary.json must be an object")
        serialized_keys = collect_keys(summary)
        leaked = serialized_keys & forbidden_keys
        require(not leaked, f"{package.name}/animation-summary.json contains forbidden keys: {sorted(leaked)}")
        relative_video = (package / f"{project_id}.mp4").relative_to(ROOT).as_posix()
        blob = subprocess.run(
            ["git", "show", f"HEAD:{relative_video}"],
            cwd=ROOT,
            check=True,
            capture_output=True,
        ).stdout
        require(blob.startswith(b"version https://git-lfs.github.com/spec/v1\n"), f"{relative_video} is not an LFS pointer")


def validate_learning_metadata() -> None:
    for pattern in ("approved/*.md", "successes/*.json"):
        for path in (ROOT / "learning_rule").glob(pattern):
            validate_public_text(path)


def collect_keys(value: object) -> set[str]:
    if isinstance(value, dict):
        keys = {str(key).lower() for key in value}
        for child in value.values():
            keys.update(collect_keys(child))
        return keys
    if isinstance(value, list):
        keys: set[str] = set()
        for child in value:
            keys.update(collect_keys(child))
        return keys
    return set()


def main() -> None:
    validate_plugin()
    validate_marketplace()
    validate_skill()
    validate_repository_policy()
    validate_review_packages()
    validate_learning_metadata()
    print("metadata validation passed")


if __name__ == "__main__":
    main()
