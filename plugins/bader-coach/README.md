# bader-coach

A Claude Code plugin that warns when Claude is used against the org's rules or the costly way. It is a
set of hooks: it never edits anything, it only asks before an action or tells about it. Node only, no
dependencies, no child processes, so it runs the same on Linux, macOS and Windows.

It needs `node` on the `PATH` (any version from 18). Without it every hook call fails with an error
line and nothing is checked; `node --version` tells.

## Install

Once per machine, at user scope, so it covers every folder (the all-repos workspace chat included):

```bash
claude plugin marketplace add baderOrg/.github
claude plugin install bader-coach@baderOrg --scope user
```

Then restart Claude Code, or run `/reload-plugins`. `/plugin` lists it under **Installed**.

A repo can also offer it to anyone who opens it, from its committed `.claude/settings.json`:

```json
{
  "extraKnownMarketplaces": {
    "baderOrg": { "source": { "source": "github", "repo": "baderOrg/.github" }, "autoUpdate": true }
  },
  "enabledPlugins": { "bader-coach@baderOrg": true }
}
```

## Updates

A marketplace that is not Anthropic's has **auto-update off by default**. Turn it on once: `/plugin` ›
**Marketplaces** › `baderOrg` › auto-update on. A settings entry with `"autoUpdate": true` (as above) does
the same. With it on, Claude Code pulls new versions in the background after a session starts and says
`Plugin updated: bader-coach · Run /reload-plugins to apply`. Without it, update by hand:
`claude plugin update bader-coach@baderOrg`.

Every change to the plugin bumps `version` in `.claude-plugin/plugin.json`; without a new version the
update is not picked up.

## The rules

The session's repo is the repo of the session's **first** working folder; a later `cd` does not move it.
A git worktree counts as its main repo. The shell rules (R1b, R2, R4) read both the Bash tool and the PowerShell tool, which Claude Code uses
by default on Windows. In a shell command, a relative path counts from the shell's
current folder, so a shell left in another repo by an earlier `cd` counts as that repo.

How often:
- a **tell** is given once per session per subject (a repo, a file);
- R1 asks for each edit in that repo until one runs; after a yes it is quiet for that repo for the
  rest of the session, while after a no it asks again;
- R2 asks every time.

| # | When | Level | Why |
|---|---|---|---|
| R1 | Edit, Write or NotebookEdit on a file in another repo than the session's | ask | That repo's `CLAUDE.md`, rules and MCP never load here, and the context grows fast. Work on a repo from a chat opened on its folder. |
| R1b | A Bash or PowerShell command that writes into another repo (`>`, `tee`, `sed -i`, `cp`/`mv`/`rm`/`mkdir`/`touch`, `Set-Content`, `Out-File`, `Copy-Item`, `Remove-Item`, `New-Item`, a git write with `-C <path>`, or any of these after `cd <path>`) | tell | Same reason, for the shell route. |
| R2 | `git add .`, `git add -A` or `--all` with no pathspec, `git commit -a` | ask | Org rule: commits name explicit pathspecs, so unrelated work never lands in the same commit. |
| R3 | More than 15 Read or Grep calls into one other repo in a session | tell | Reading a whole other repo fills the context. Read the one fact by path, or open a chat there. |
| R4 | `cat`, `less`, `type` or `Get-Content` of one file over 100 KB, when its output is not piped, redirected or cut with `-Head`/`-Tail` | tell | The whole file enters the context; `Read` with `offset`/`limit` or `grep` does not. |
| R5 | 25 or more `get_screenshot` / `use_figma` calls in a session | tell | Every screenshot grows the context; long Figma sessions are the costliest. |
| CTX | The context passes 120k tokens (checked when a prompt is sent) | tell | Every turn re-sends the whole context. Claude ends the reply with one ready line: `/clear` when the task is finished, a `/compact` with a keep/drop list in the middle of one. |

- **ask** shows a confirm prompt with the reason (labelled `[plugin:bader-coach]`), in auto mode too.
- **tell** shows a line to the person and adds the same line to Claude's context. The call goes on.
- Paths under the OS temp folder, `/tmp`, `~/.claude/` and `~/.config/` are never checked.
- Any error in the plugin prints nothing and lets the call through.

## Config

Last one wins: the plugin's defaults, then `~/.claude/coach.json` (the person), then
`<repo>/.claude/coach.json` (the team, committed in the repo the session is opened on).

```json
{
  "off": ["R3"],
  "on": ["R3"],
  "R3": { "limit": 30 },
  "R4": { "kb": 200 },
  "R5": { "limit": 40, "rules": ".claude/rules/figma.md" },
  "context": { "limit": 200000 },
  "ignore": ["~/scratch"]
}
```

`off` and `ignore` add up across the files; `on` takes a rule out of `off` again. `R5.rules` is the path the
R5 warning points at (a repo's Figma turn rules). `CONTEXT_WARN_TOKENS` in the environment overrides
`context.limit`.

## What it records

- `<os temp>/claude-coach-<user>/<session_id>.json`: the session's first folder, its repo, the warnings already
  given and the counters. Files older than 7 days are deleted.
- `~/.claude/coach-log.jsonl`: one line per warning given, with the date, the rule, the level and repo
  names. Never a command or file content. Read it to see which rules fire, and tune them.

## Adding a rule

1. In `scripts/coach.mjs`, add its message to `MESSAGES` and its check in `run()`, calling
   `fire(rule, level, subject, message)`. Use `ask` only for a written org rule; everything else is `tell`.
   A tell is marked as given when it fires; an ask is not, since the person may say no (see R1's
   PostToolUse branch for marking one after a yes).
   A default limit goes in `DEFAULTS`.
2. If it needs a new tool, add the tool to the `matcher` in `hooks/hooks.json`.
3. In `scripts/coach.test.mjs`, a test where it fires, one where it stays silent, and one where a repeat
   stays silent.
4. Add it to the table above, bump `version` in `.claude-plugin/plugin.json`, and run:

```bash
node --test plugins/bader-coach/scripts/
claude plugin validate .
```
