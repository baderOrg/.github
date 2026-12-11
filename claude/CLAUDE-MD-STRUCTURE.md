# How a repo's agent context grows (any project)

Claude Code re-sends every loaded `CLAUDE.md` with every request, so each line is paid for on every turn.
The answer is not a smaller project. It is a fixed place for each kind of knowledge, so anyone who adds or
edits a rule knows where it goes, and the always-loaded file stays small.

## The layout

```
CLAUDE.md                     always true here, under 200 lines (aim for 120): what this is, the commands,
                              the non-negotiable rules, and one pointer line per file below
AGENTS.md                     entry point for other tools (Codex, Cursor, Gemini); points at CLAUDE.md and lists
                              the rule files by path, because those tools do not read `.claude/rules/`
.claude/rules/<area>.md       the rules of ONE area, loaded only when a file matching `paths:` is touched
docs/<topic>.md               long reference, read on demand (a pointer in CLAUDE.md says when)
docs/features/<area>.md       what one feature does today, its business rules and its journey
.claude/skills/<name>/        a multi-step procedure ("how to add a feature", "how to cut a release")
<subfolder>/CLAUDE.md         monorepos only: loads when Claude opens a file in that subfolder
```

## Why this shape (what the big tools do)

- **Anthropic (Claude Code memory docs):** target under 200 lines per `CLAUDE.md`, because longer files
  cost context and lower adherence. Area-only instructions go to `.claude/rules/` with `paths:`; a
  multi-step procedure goes to a skill. `@imports` only organise a file, they do not shrink its cost.
  Nested `CLAUDE.md` files in subfolders load on demand. Run `/doctor prompt-audit` now and then.
- **AGENTS.md (the cross-tool convention, used by Codex, Cursor, Gemini CLI, Copilot and others):** one
  file per subproject, the nearest file wins. The OpenAI repo has dozens. No size rule is published.
- **Cursor:** rules scoped by file pattern, each under 500 lines, "always apply" kept for global context
  only; a catch-all glob attaches the rule everywhere, which defeats the scoping.
- The 150-line cap on a rule file below is this repo's own choice (stricter than Cursor's 500, and
  Anthropic gives no number). Change it in the check if a team needs another.

## Where a new thing goes

| What you are adding | Where | Never |
|---|---|---|
| A rule that applies to the whole repo, in one or two lines | `CLAUDE.md`, in the section it belongs to | a new `##` section named after a date or a feature |
| A rule for one area (a folder, a layer, a file type) | `.claude/rules/<area>.md` with `paths:` | `CLAUDE.md` |
| A rule about HOW to work (git, planning, review), with no file to match | `CLAUDE.md` (it is short) or a skill | a `paths:` rule: it loads only when a matching file is touched, so it would be missed |
| A multi-step procedure | a skill in `.claude/skills/` | `CLAUDE.md` |
| A long explanation, a table, a command reference | `docs/<topic>.md`, plus one pointer line in `CLAUDE.md` | pasting it into `CLAUDE.md` |
| How a feature works today | `docs/features/<area>.md` | `CLAUDE.md` |
| What changed and when (history) | the change note or the changelog | `CLAUDE.md` |
| A fact another repo owns (API, product rule, design) | a link to its home | a copy |

## Adding or editing a rule: the steps

1. Find the file that owns the topic (`grep` the topic in `CLAUDE.md` and `.claude/rules/`). Edit it there. One topic, one home.
2. No file owns it and it is about one area: create `.claude/rules/<area>.md` with `paths:` frontmatter, and add one pointer line to `CLAUDE.md`.
3. It is true for the whole repo and short: add it to `CLAUDE.md`. If that pushes the file past the limit, move the biggest area out first (step 2).
4. A rule file past 150 lines is split by sub-area, the same way.
5. A new rule file also gets one line in `AGENTS.md`, so other tools find it.
6. Never use `@imports` to make `CLAUDE.md` look shorter: the imported text still loads every turn.
7. Edited a rule that another file repeats? Fix the one home and delete the copy, so two rules never disagree.
8. Run `node claude/check-claude-md.mjs <repo dir>` (see below) before you finish.

A rule file looks like this:

```markdown
---
paths:
  - "lib/features/**"
---
# <Area> rules
One rule per bullet. The reason in a few words. A pointer to the long text in docs/, never the long text.
```

## What the check reports

`claude/check-claude-md.mjs <repo dir>` in this repo:
- a `CLAUDE.md` over 200 lines, or with more than 5 dated `##` sections (a feature log growing inside it);
- a `.claude/rules/*.md` file without `paths:` (it would load on every turn, like `CLAUDE.md`);
- a `.claude/rules/*.md` file over 150 lines;
- a `paths:` that is a bare catch-all (`**`, `**/*`, `*`), which loads the rule on every file.

Each repo calls it from CI through `.github/workflows/check-claude-md.yml` (report only).
