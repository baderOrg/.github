#!/usr/bin/env node
// MARKED COPY. The source is plugins/team-workflow/scripts/check-claude-md.mjs in
// baderOrg/flutter-shared-architecture: change it there first, then copy it here below this
// block (only the "Where new content goes" line differs). It stays here because
// .github/workflows/check-claude-md.yml downloads it from this repo's public raw path.
// Report every CLAUDE.md (and AGENTS.md imported into one) that is too big to load on every turn.
//
// Claude Code re-sends each loaded CLAUDE.md with every request, so its size is paid per turn.
// Anthropic's guidance: under ~200 lines; area knowledge goes to files that load on demand
// (docs/, or .claude/rules/<area>.md with `paths:`). Usage:
//   node check-claude-md.mjs [repo dir]        exit 1 when something is over the limit
// Also checks .claude/rules/*.md: `paths:` present, under CLAUDE_RULE_MAX_LINES (150).
// Where new content goes: claude/CLAUDE-MD-STRUCTURE.md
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
// A rule file must carry `paths:` (else it loads on every turn like CLAUDE.md) and stay small.
const MAX_RULE_LINES = Number(process.env.CLAUDE_RULE_MAX_LINES || 150);
function* walkRules(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(e.name)) continue;
    const p = path.join(dir, e.name);
    if (!e.isDirectory()) continue;
    if (e.name === 'rules' && path.basename(dir) === '.claude') {
      for (const f of fs.readdirSync(p)) if (f.endsWith('.md')) yield path.join(p, f);
    } else yield* walkRules(p);
  }
}
for (const f of walkRules(root)) {
  const text = fs.readFileSync(f, 'utf8');
  const rel = path.relative(root, f);
  const fm = /^---\n([\s\S]*?)\n---/.exec(text);
  const problems = [];
  if (!fm || !/^paths:/m.test(fm[1])) problems.push('no `paths:` frontmatter (loads on every turn)');
  if (fm && /^\s*-\s*["']?(\*\*|\*\*\/\*|\*)["']?\s*$/m.test(fm[1])) problems.push('`paths:` is a catch-all (loads on every file)');
  const lines = text.split('\n').length;
  if (lines > MAX_RULE_LINES) problems.push(`${lines} lines (limit ${MAX_RULE_LINES}): split by sub-area`);
  if (problems.length) {
    findings++;
    console.log(`${rel}: ${problems.join('; ')}`);
  }
}
console.log(`check-claude-md: ${findings} finding${findings === 1 ? '' : 's'}`);
process.exit(findings ? 1 : 0);
