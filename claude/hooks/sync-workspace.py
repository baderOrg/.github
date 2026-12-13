#!/usr/bin/env python3
"""SessionStart hook: keep the workspace CLAUDE.md in step with its source.

Usage (in ~/.claude/settings.json, hooks.SessionStart):
    python3 ~/.claude/hooks/sync-workspace.py <source file> <workspace CLAUDE.md>

The source is the vault's system/agent-config/workspace-CLAUDE.md. The target is the CLAUDE.md in
the folder that holds every repo, so Claude Code loads it in each of them. A copy, not a link: a
link pointing outside a repo is an external import and needs an approval in every repo.

It acts only when the session starts under the target's folder (the workspace root): a session
opened anywhere else (another company's project, a personal folder) leaves the file untouched and
prints nothing. The session folder is the `cwd` of the hook input on stdin, or the hook's own
working folder when there is none.

Prints one line (added to the session context) only when it copied. Never fails a session:
any problem is reported in one line and the hook exits 0.
"""
import filecmp
import json
import os
import shutil
import sys
from pathlib import Path


def session_folder():
    """The session's folder: the hook input's `cwd`, else this process's working folder."""
    try:
        if not sys.stdin.isatty():
            data = json.loads(sys.stdin.read() or "{}")
            if isinstance(data, dict) and data.get("cwd"):
                return Path(data["cwd"]).expanduser()
    except (OSError, ValueError):
        pass
    return Path(os.getcwd())


def is_under(path, root):
    try:
        path.resolve().relative_to(root.resolve())
        return True
    except ValueError:
        return False


def main(argv):
    if len(argv) != 3:
        print("sync-workspace: usage: sync-workspace.py <source> <target>")
        return 0
    src, dst = Path(argv[1]).expanduser(), Path(argv[2]).expanduser()
    if not is_under(session_folder(), dst.parent):
        return 0
    if not src.is_file():
        print(f"sync-workspace: source not found ({src}); the workspace CLAUDE.md was not checked.")
        return 0
    if dst.is_file() and filecmp.cmp(src, dst, shallow=False):
        return 0
    try:
        shutil.copyfile(src, dst)
    except OSError as e:
        print(f"sync-workspace: could not copy to {dst}: {e}")
        return 0
    print(f"sync-workspace: {dst} updated from {src}; it applies from the next session.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
