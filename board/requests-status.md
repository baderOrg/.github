# Requests status (shared procedure)

The single source of the `/requests-status` command in every Bader repo. The repo's command file names
`APP` (its `from:` label) and `REPO` (its own repo name). Board: https://github.com/orgs/baderOrg/projects/1.

## 1. Fixed, not bound yet (act on these)

```bash
gh search issues --owner baderOrg --label from:<APP> --state closed --limit 50 \
  --json repository,number,title,url,labels \
  --jq '.[]|select([.labels[].name]|index("bound:<APP>")|not)|"\(.repository.name)#\(.number) \(.title) \(.url)"'
```

For each one, read the closing comment with `gh issue view <n> -R baderOrg/<repo> --comments`. It carries what is needed to bind the fix: the names, a sample, error codes and edge cases.

- **Closed as completed:** bind it, or tell the owner it is ready to bind if that is a bigger task.
  - A backend fix in a Flutter app: `npx devkit backend bind prompt <feature>`. On the web: `npm run api:gen`, then the module.
  - A design fix: `npx devkit design sync`.

  Once bound, comment `Bound in <REPO> @<short sha>` and add the label with `gh issue edit <n> -R baderOrg/<repo> --add-label bound:<APP>`.
- **Closed as not planned:** report the reason to the owner and update the gap line it blocked. Then add `bound:<APP>`, so it is not listed again.

## 2. Still open, raised by this repo

```bash
gh project item-list 1 --owner baderOrg --format json --limit 200 \
  --jq '.items[]|select((.labels // [])|index("from:<APP>"))|select(.status != "Done")|"\(.status)\t\(.priority // "-")\t\(.content.repository)#\(.content.number)\t\(.title)"'
```

Show one short table: status, priority, issue and title. Do not read the bodies unless asked.

## 3. Incoming to this repo

`gh issue list -R baderOrg/<REPO> --state open --json number,title,issueType --jq '.[]|"#\(.number) \(.issueType.name // "-") \(.title)"'`

These are issues another side opened here, for example a `Design sync` from the design. For each `Inbox` one:
- read it and open its screen link;
- move it to Ready, or close it as not planned with the reason in a comment.

When it is fixed, close it with `Fixes #N` in the pull request that reaches `main`. Write a closing comment that gives the asker everything it needs (see the report-back line in `raise-request.md`).
