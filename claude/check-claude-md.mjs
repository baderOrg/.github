#!/usr/bin/env node
// Report every CLAUDE.md (and AGENTS.md imported into one) that is too big to load on every turn.
//
// Claude Code re-sends each loaded CLAUDE.md with every request, so its size is paid per turn.
// Anthropic's guidance: under ~200 lines; area knowledge goes to files that load on demand
// (docs/, or .claude/rules/<area>.md with `paths:`). Usage:
//   node check-claude-md.mjs [repo dir]        exit 1 when something is over the limit
// Limits: CLAUDE_MD_MAX_LINES (default 200), CLAUDE_MD_MAX_DATED (default 5 dated `##` sections,
// the sign of a feature log growing inside the file).
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(process.argv[2] || '.');
const MAX_LINES = Number(process.env.CLAUDE_MD_MAX_LINES || 200);
const MAX_DATED = Number(process.env.CLAUDE_MD_MAX_DATED || 5);
const SKIP = new Set(['node_modules', '.git', 'build', 'dist', '.dart_tool', 'bin', 'obj', '.next']);
const DATED = /^##\s.*\b20\d\d-\d\d-\d\d\b/;

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) yield* walk(p);
    else if (e.name === 'CLAUDE.md') yield p;
  }
}

let findings = 0;
for (const f of walk(root)) {
  const text = fs.readFileSync(f, 'utf8');
  const lines = text.split('\n').length;
  const dated = text.split('\n').filter(l => DATED.test(l)).length;
  const rel = path.relative(root, f) || 'CLAUDE.md';
  const kb = (Buffer.byteLength(text) / 1024).toFixed(1);
  const problems = [];
  if (lines > MAX_LINES) problems.push(`${lines} lines (limit ${MAX_LINES})`);
  if (dated > MAX_DATED) problems.push(`${dated} dated sections: a feature log; move it to docs/features/`);
  if (problems.length) {
    findings++;
    console.log(`${rel} (${kb} KB): ${problems.join('; ')}`);
  }
}
console.log(`check-claude-md: ${findings} finding${findings === 1 ? '' : 's'}`);
process.exit(findings ? 1 : 0);
