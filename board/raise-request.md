# Raise a cross-team request (shared procedure)

The single source of the `/raise-request` command in every Bader repo. Each repo's command file only names
`APP` (its `from:` label: `customer-app`, `merchant-app`, `merchant-web`, `website`, `admin`, `design`, `backend`)
and `REPO` (its own repo name), then has Claude read this file and follow it. Rules:
`decisions/2026-12-09-cross-team-requests-on-github.md` in the vault, and [labels/README.md](../labels/README.md).

## 1. Triage: does this deserve an issue?

| The problem | Where it goes |
|---|---|
| The backend must change (a field, an endpoint, a rule) | issue in `baderOrg/dotnet-bader-backend`, type `Backend request`, assignee `ahmedelkhyary` |
| The Figma design must change (a missing state, a variant, a token, a tap area) | issue in `baderOrg/figma-bader-app`, type `Design change`, assignee `ayman-elslamony` |
| An API response is wrong and the cause is proven | type `Bug` in `baderOrg/dotnet-bader-backend`, assignee `ahmedelkhyary`; in a Flutter app, write the body with the `flutter-clean-arch:create-backend-issue` skill |
| Figma changed and an app must apply it (from the design side) | issue in that app's repo, type `Design sync`, label `from:design`, assignee `ayman-elslamony` |
| A product question (what the app should do) | not an issue: the vault (`open-questions` → a decision). Stop and tell the owner |
| Fixable in this repo | not an issue: fix it |

## 2. Check for a duplicate

`gh issue list -R baderOrg/<target> --state all --search "<2-3 keywords>" --json number,title,state --jq '.[]|"#\(.number) \(.state) \(.title)"'`
If one matches, comment on it instead (what this repo needs, with evidence) and stop.

## 3. Write the body (English), with evidence

- **It starts with the screen, so the other side sees what the user sees.** A request with no screen link is not raised.
  - `**Screen:**` the Figma link of the screen, `https://www.figma.com/design/<file key>/?node-id=<node id>`, with `:` written as `-` in the node id.
  - In a Flutter app, the file key is in `devkit/devkit.config.json` and the node id is the screen's id in `devkit/design/screens/<path>/<name>.json`. Add the screen's PNG: `https://github.com/baderOrg/<REPO>/blob/main/devkit/design/screens/<path>/<name>.png`.
  - On the web, give the Figma link of the page, or the vault board image of the screen.
  - When the ask is about one part of the screen, add that part's node id.
- **Backend request:**
  - `**Needed by:**`: the screen and its spec key;
  - `**Today:**`: what the backend returns, with the OpenAPI or the code at a short sha, `file:line`;
  - `**Ask:**`: the exact change, with a sample response;
  - `**Until then:**`: what this repo does meanwhile.
- **Design change:**
  - the component or screens, with their node ids;
  - `**Today:**`, with the `.spec.md` path and the exact line, or the PNG;
  - `**Wanted:**`, `**Do not touch:**` and `**Report back:**`.
- **Design sync:**
  - the breaking changes: a removed property, a changed node id, a new variant axis;
  - the changed components, with their node ids and Figma links, and the screens they reach;
  - the commits;
  - the vault decision.
- End every body with this line, as written:

  > **Report back:** names (fields, routes, variants, tokens) and the sha, plus anything the asker needs to use
  > the fix: a sample request and response, error codes, auth and roles, limits and paging, edge cases, and how
  > to try it. Close with `Fixes #N` in the pull request or commit that reaches `main`, or close as not planned with the reason.
- **Redact:** no token, phone number, device id, or `.env` value.

## 4. Create it, then set the board fields

```bash
url=$(gh issue create -R baderOrg/<target> --title "<short ask>" --body-file <file> \
  --label from:<APP> --type "<Backend request | Design change | Design sync | Bug>" \
  --assignee <ahmedelkhyary for the backend | ayman-elslamony for design and apps> --project "Bader cross-team")
```

A label missing in that repo means the labels were not synced: run `labels/sync-labels.sh <target>` from a
clone of `baderOrg/.github`. The type is a GitHub issue type of the org, not a label.

The board adds the item in **Inbox** by itself. Set Priority and Needed by (the ids are fixed for project 1):

```bash
P=PVT_kwDOFTiHyc4BvQnr
item=$(gh project item-list 1 --owner baderOrg --format json --limit 200 \
  --jq ".items[]|select(.content.url==\"$url\")|.id")
# Priority: P1 = blocks a screen now, P2 = needed for binding, P3 = later
gh project item-edit --id $item --project-id $P --field-id PVTSSF_lADOFTiHyc4BvQnrzhtRgVY \
  --single-select-option-id <P1 f969a102 | P2 32ec578b | P3 6b93d599>
gh project item-edit --id $item --project-id $P --field-id PVTF_lADOFTiHyc4BvQnrzhtRgV0 --text "<screen or spec key>"
```

When it waits on another open issue, mark it "blocked by" that issue (issue page → Relationships), instead of a link in the text.

## 5. Link it where this repo waits

Put the issue link where the work is blocked: the repo's gaps file, if it has one (`DEFINITION_OF_DONE_GAPS.md`), or the feature's spec doc. Tell the owner the URL in one line.
