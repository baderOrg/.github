# Board labels

`labels.json` lists the labels of the "Bader cross-team" board (https://github.com/orgs/baderOrg/projects/1) and is their single source. Every repo of the org carries the same set.

| Label | Meaning |
|---|---|
| `from:<customer-app \| merchant-app \| admin \| design>` | who raised the issue |
| `type:backend-request` | another part needs a backend field, endpoint or rule |
| `type:design-change` | an app needs a Figma change (app to design) |
| `type:design-sync` | Figma changed and the app must apply it (design to app; the app runs `npx devkit design sync`) |
| `type:bug` | something works wrong |
| `bound:<app>` | that app has used the fix |

## A new repo

Run once, from a clone of this repo:

```bash
labels/sync-labels.sh <new-repo-name>
```

`labels/sync-labels.sh --all` brings every repo up to date after `labels.json` changes. It only creates or updates labels and never deletes one.

An org owner can also list the same labels under the organization's **Settings → Repository → Repository labels**. Then GitHub adds them to every new repo by itself. GitHub has no API for that list, so it is kept in step with `labels.json` by hand.
