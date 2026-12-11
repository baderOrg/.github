#!/usr/bin/env python3
"""UserPromptSubmit hook: say when a session has grown too big.

Usage (in ~/.claude/settings.json, hooks.UserPromptSubmit):
    python3 ~/.claude/hooks/context-size.py

Why: every request re-sends the whole conversation, so cost is turns x context. Measured on the
Bader chats (2026-12-11): sessions average 180k to 290k tokens per turn, while a fresh one starts
near 55k. Finishing a request and starting a new session is the biggest saving there is.

It reads transcript_path from the hook input, takes the last assistant usage in it, and when
input + cache read + cache write passes the limit (default 150000, or CONTEXT_WARN_TOKENS), it
prints one line that Claude sees with the prompt. Below the limit it prints nothing.
"""
import json
import os
import sys

TAIL_BYTES = 4 * 1024 * 1024  # the last usage is near the end; never read a whole big log


def last_context(path):
    try:
        with open(path, "rb") as f:
            f.seek(0, os.SEEK_END)
            size = f.tell()
            f.seek(max(0, size - TAIL_BYTES))
            lines = f.read().decode("utf-8", "replace").splitlines()
    except OSError:
        return None
    for line in reversed(lines):
        if '"usage"' not in line:
            continue
        try:
            rec = json.loads(line)
        except ValueError:
            continue
        if rec.get("type") != "assistant":
            continue
        u = (rec.get("message") or {}).get("usage") or {}
        if u:
            return (u.get("input_tokens", 0) + u.get("cache_read_input_tokens", 0)
                    + u.get("cache_creation_input_tokens", 0))
    return None


def main():
    try:
        data = json.load(sys.stdin)
    except ValueError:
        return 0
    limit = int(os.environ.get("CONTEXT_WARN_TOKENS", "150000"))
    ctx = last_context(data.get("transcript_path") or "")
    if ctx is None or ctx < limit:
        return 0
    print(f"Context is {ctx // 1000}k tokens; every turn re-sends all of it. Finish this request, "
          f"write the repo's handoff if it keeps one, and end your reply by telling the user, in "
          f"their language, that the context is {ctx // 1000}k and to run /clear (or open a new "
          f"session) before the next task.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
