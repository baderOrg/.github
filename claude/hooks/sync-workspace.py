#!/usr/bin/env python3
"""SessionStart hook: keep the workspace CLAUDE.md in step with its source.

Usage (in ~/.claude/settings.json, hooks.SessionStart):
    python3 ~/.claude/hooks/sync-workspace.py <source file> <workspace CLAUDE.md>

The source is the vault's system/agent-config/workspace-CLAUDE.md. The target is the CLAUDE.md in
the folder that holds every repo, so Claude Code loads it in each of them. A copy, not a link: a
link pointing outside a repo is an external import and needs an approval in every repo.

Prints one line (added to the session context) only when it copied. Never fails a session:
any problem is reported in one line and the hook exits 0.
"""
import filecmp
import shutil
import sys
from pathlib import Path


def main(argv):
    if len(argv) != 3:
        print("sync-workspace: usage: sync-workspace.py <source> <target>")
        return 0
    src, dst = Path(argv[1]).expanduser(), Path(argv[2]).expanduser()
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
