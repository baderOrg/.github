# Board labels

`labels.json` lists the labels of the "Bader cross-team" board (https://github.com/orgs/baderOrg/projects/1) and is their single source. Every repo of the org carries the same set.

| Label | Meaning |
|---|---|
| `from:<customer-app \| merchant-app \| admin \| design>` | who raised the issue |
| `bound:<app>` | that app has used the fix |

**What kind of issue it is goes in the issue type, not in a label** (2026-12-10). The org's issue types are:
- `Backend request`: another part needs a backend field, endpoint or rule;
- `Design change`: an app needs a Figma change (app to design);
- `Design sync`: Figma changed and the app must apply it (design to app);
- `Bug`: something works wrong;
- `Task` and `Feature`: GitHub's defaults, for a repo's own work.

**Assignee by area:** the backend (`dotnet-bader-backend`) goes to `ahmedelkhyary`; design and the apps go to `ayman-elslamony`. The issue forms set the type and the assignee themselves. With the CLI, use `gh issue create --type "<type>" --assignee <login>`.

**Relationships:** an issue that waits on another is marked "blocked by" that issue, and a large request is split into sub-issues. Do not use a link in the text for this.

The old `type:` labels stay on old issues as history. New issues do not get them.

## A new repo

Run once, from a clone of this repo:

```bash
labels/sync-labels.sh <new-repo-name>
```

`labels/sync-labels.sh --all` brings every repo up to date after `labels.json` changes. It only creates or updates labels and never deletes one.

An org owner can also list the same labels under the organization's **Settings → Repository → Repository labels**. Then GitHub adds them to every new repo by itself. GitHub has no API for that list, so it is kept in step with `labels.json` by hand.
