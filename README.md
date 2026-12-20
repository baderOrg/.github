# baderOrg/.github

The shared setup for every repo of **Bader** (بادر): how one team asks another for a change, and the defaults
every repo inherits. Read this first if you are new to the org, a person or an AI model.

The reasons behind every rule are in the vault decision
`decisions/2026-12-09-cross-team-requests-on-github.md` (private repo `baderOrg/obsidian-bader-vault`).
This repo holds the working parts.

## The idea in one paragraph

When one part of Bader needs another part to change, for example an app needs a backend field or a Figma
state, it opens a **GitHub issue in the repo that will fix it**, never in its own repo. Every such issue sits
on one org board, **"Bader cross-team"** (https://github.com/orgs/baderOrg/projects/1). The fixing side
answers in the issue and closes it. The asking side then uses the fix and marks it as used. Nothing is
tracked in chat, in a pasted prompt or in a local list.

## What is in this repo

| Path | What it does |
|---|---|
| `.github/ISSUE_TEMPLATE/` | The issue forms (backend request, design change). GitHub shows them in **every org repo that has no forms of its own**. Each form sets the issue type, the assignee and the board by itself. |
| `board/raise-request.md` | The steps of the `/raise-request` command: which repo, the duplicate check, the issue body, the board fields. |
| `board/requests-status.md` | The steps of the `/requests-status` command: what was fixed and not used yet, what is still open, what came in. |
| `labels/labels.json` | The single source of the board labels. Every repo carries the same set. |
| `labels/sync-labels.sh` | Writes those labels into one repo, or into all of them (`--all`). It never deletes a label. |
| `labels/README.md` | The full rules: issue types, labels, assignees, the screen link, the closing comment, relationships. |
| `.github/workflows/sync-labels.yml` | Runs the label sync on every change to `labels.json`, every Monday, and on demand. |
| `claude/hooks/sync-workspace.py` | Claude Code `SessionStart` hook: keeps the workspace `CLAUDE.md` (the folder that holds every repo) a copy of its source in the private vault. Installed by the vault's `setup-machine` prompt. |
| `claude/CLAUDE-MD-STRUCTURE.md` | Where new agent knowledge goes in any repo (`CLAUDE.md`, `.claude/rules/`, `docs/`), and the steps to add or edit a rule. `claude/check-claude-md.mjs` enforces it. The source is now the `team-workflow` plugin in `baderOrg/flutter-shared-architecture` (`docs/claude-md-structure.md`); change it there first. |
| `claude/WORKING-MODEL.md` | How one person runs a long piece of work with Claude Code: the planner chat, one-line hand-offs, one fresh Opus review per big step. A marked copy of `plugins/team-workflow/docs/working-model.md` in `baderOrg/flutter-shared-architecture` (the `team-workflow` plugin); change it there first. |
| `claude/hooks/context-size.py` | Claude Code `UserPromptSubmit` hook: past 150k tokens of context, tells Claude to finish the request and ask for `/clear`. Every turn re-sends the whole context, so long sessions are the main cost. Replaced by the `CTX` rule of `ai-coach` (the `org-toolkit` marketplace of `baderOrg/flutter-shared-architecture`); kept until every machine has moved to the plugin. |
| `claude/check-claude-md.mjs` | Reports a `CLAUDE.md` over 200 lines, or one growing a dated feature log. A marked copy of `plugins/team-workflow/scripts/check-claude-md.mjs` in `baderOrg/flutter-shared-architecture`, kept here because the workflow below downloads it from this public path. |
| `.claude-plugin/marketplace.json` | Makes this repo a Claude Code plugin marketplace named `baderOrg`. It lists no plugin now: `bader-coach` was replaced by `ai-coach@org-toolkit` from `baderOrg/flutter-shared-architecture` (install: `claude plugin marketplace add baderOrg/flutter-shared-architecture`, then `claude plugin install ai-coach@org-toolkit --scope user`). |
| `.github/workflows/check-claude-md.yml` | Reusable, report only: a repo calls it to run that check on its pull requests. |

## How an issue moves

```mermaid
flowchart LR
  A[An app or the design finds a need] -->|/raise-request or a form| B[Issue in the fixing repo<br/>board: Inbox]
  B --> C[Ready]
  C --> D[In progress]
  D -->|pull request says Fixes #N,<br/>closing comment with everything needed| E[Done]
  E -->|/requests-status in the asking repo| F[Used: label bound:app]
```

## The rules, short

Full text in [labels/README.md](labels/README.md).

- **Where:**
  - backend changes go in `dotnet-bader-backend`;
  - design changes go in `figma-bader-app`;
  - a design sync (Figma changed, an app must follow) goes in that app's repo.
- **Issue type** (an org issue type, not a label): `Backend request`, `Design change`, `Design sync` or `Bug`.
- **Labels:**
  - `from:<app>` says who asked. A form adds it by itself in the backend and Figma repos, through their `label-from-form.yml`.
  - `bound:<app>` means the asker has used the fix.
- **Assignee:** backend issues go to `ahmedelkhyary`; design and app issues go to `ayman-elslamony`.
- **Every issue starts with the screen:** the Figma link of the screen, with its `node-id`, plus its PNG when there is one. A request with no screen link is not raised.
- **The closing comment gives the asker everything it needs to use the fix:**
  - the names (fields, routes, components) and the sha;
  - a sample request and response;
  - error codes, auth and roles, limits and paging;
  - edge cases, and how to try it.
- **Code reaches `main` through a pull request** that says `Fixes #N`, and someone reads the diff before it is merged. GitHub Free cannot enforce this on private repos, so each repo's `CLAUDE.md` states it. Claude never merges.
- **Waiting on another issue:** mark it "blocked by" that issue. Split a large request into sub-issues.
- **Not an issue:**
  - a product question goes to the vault's `open-questions`;
  - something fixable in your own repo, just fix it.

## For an AI model working in any Bader repo

- **Never copy the steps of `board/` into a repo.** Each repo's `.claude/commands/raise-request.md` and `requests-status.md` only set `APP` and `REPO`, then read the steps from here with:
  `gh api repos/baderOrg/.github/contents/board/<file>.md -H "Accept: application/vnd.github.raw"`.
  If that read fails, stop and tell the person; never work from memory.
- **Never create or edit a board label in a single repo.** Change `labels/labels.json` here and the workflow spreads it.
- **Read the closing comment of an issue before using its fix.** It holds the contract.
- **The ids of the board fields are fixed:** Priority and Needed by are listed in `board/raise-request.md`.
- **Ask before you open an issue on another person's behalf.** Opening one notifies the assignee.

## Connect a new repo

Labels arrive by themselves: the Monday sync, or **Actions → Sync board labels → Run workflow** right away.
For the rest, open Claude in the new repo and paste this prompt, with the two values filled in:

```text
Connect this repo to the Bader cross-team board. Read https://github.com/baderOrg/.github first
(README.md, labels/README.md, board/). Values: APP=<from-label name, e.g. admin>, REPO=<this repo's name>.

1. Create .claude/commands/raise-request.md and .claude/commands/requests-status.md as thin wrappers,
   copied from baderOrg/flutter-bader-customer-app/.claude/commands/ with APP and REPO changed. No steps
   inside them: they read board/ from baderOrg/.github.
2. Add a "Cross-team requests" section to this repo's CLAUDE.md, modelled on the one in
   baderOrg/nextjs-bader-website/CLAUDE.md: where requests go, issue type, labels from:APP and bound:APP,
   assignees, the screen link first, the full report back, the two commands, and the pull request rule.
3. If this repo will RECEIVE requests through the forms (like the backend or the Figma repo), copy
   .github/workflows/label-from-form.yml from baderOrg/dotnet-bader-backend, and add an "incoming requests"
   block to CLAUDE.md that lists the open issues at the start of a session.
4. If APP is a new name, it must be added in baderOrg/.github, in one pull request:
   from:APP and bound:APP in labels/labels.json, APP in the "Raised by" options of both forms, and APP in
   the APP list at the top of board/raise-request.md. Then tell the owner to add the same name to the
   vault decision and to the org's default labels.
5. Show me the diff. Do not commit or push until I say so.
```

## Upkeep

- **`LABELS_TOKEN`** is the secret the sync workflow uses: a fine-grained token owned by baderOrg, with Issues read and write on all repositories. It **expires on 2027-12-11**. Renew it before then, or the sync stops with "The secret LABELS_TOKEN is missing" or an auth error.
- **The org's default labels** (Settings → Repository → Repository labels) give a new repo the labels at birth. GitHub has no API for them, so after a change to `labels.json` they are updated by hand.
- **A change to this repo** changes every repo's commands at once, so it goes through a pull request from now on.
