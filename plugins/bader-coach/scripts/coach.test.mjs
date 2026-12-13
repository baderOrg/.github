// node --test plugins/bader-coach/scripts/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tokenize, blanketGit, bashWriteTargets, findRepo, expand } from './coach.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const COACH = path.join(HERE, 'coach.mjs');
const CTX = path.join(HERE, 'context-size.mjs');

// Fixtures: two repos side by side, a worktree of the first, a big file, a fake home.
const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'coach-test-')));
const A = path.join(root, 'repo-a');
const B = path.join(root, 'repo-b');
const WT = path.join(A, '.claude', 'worktrees', 'wt');
const HOME = path.join(root, 'home');
fs.mkdirSync(path.join(A, '.git', 'worktrees', 'wt'), { recursive: true });
fs.mkdirSync(path.join(B, '.git'), { recursive: true });
fs.mkdirSync(path.join(B, 'lib'), { recursive: true });
fs.mkdirSync(WT, { recursive: true });
fs.writeFileSync(path.join(WT, '.git'), `gitdir: ${path.join(A, '.git', 'worktrees', 'wt')}\n`);
fs.mkdirSync(path.join(HOME, '.claude'), { recursive: true });
fs.writeFileSync(path.join(A, 'big.json'), 'x'.repeat(150 * 1024));
fs.writeFileSync(path.join(A, 'small.txt'), 'hi');
process.env.COACH_HOME = HOME;

let n = 0;
const env = () => ({ ...process.env, COACH_HOME: HOME, COACH_STATE_DIR: path.join(root, 'state'), COACH_DEFAULT_IGNORE: '' });

function hook(script, input) {
  const r = spawnSync(process.execPath, [script], { input: typeof input === 'string' ? input : JSON.stringify(input), env: env(), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout ? JSON.parse(r.stdout) : null;
}

const session = () => `s${++n}`;
const pre = (sid, tool_name, tool_input, cwd = A) => hook(COACH, { session_id: sid, hook_event_name: 'PreToolUse', cwd, tool_name, tool_input });
const post = (sid, tool_name, tool_input, cwd = A) => hook(COACH, { session_id: sid, hook_event_name: 'PostToolUse', cwd, tool_name, tool_input });

test('R1 asks on an edit in another repo, and not in its own repo', () => {
  const s = session();
  assert.equal(pre(s, 'Edit', { file_path: path.join(A, 'small.txt') }), null);
  const out = pre(s, 'Write', { file_path: path.join(B, 'lib', 'new-file.dart') });
  assert.equal(out.hookSpecificOutput.permissionDecision, 'ask');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /R1/);
});

test('R1 asks again after a no, and stays silent once an edit there ran', () => {
  const s = session();
  const edit = { file_path: path.join(B, 'lib', 'x.dart') };
  assert.equal(pre(s, 'Edit', edit).hookSpecificOutput.permissionDecision, 'ask');
  assert.equal(pre(s, 'Edit', edit).hookSpecificOutput.permissionDecision, 'ask', 'no PostToolUse: the person said no');
  assert.equal(post(s, 'Edit', edit), null);
  assert.equal(pre(s, 'Edit', { file_path: path.join(B, 'y') }), null, 'after a yes, silent for that repo');
});

test('R1: the session repo is the first cwd, a later cd does not move it', () => {
  const s = session();
  pre(s, 'Read', { file_path: path.join(A, 'small.txt') });
  const out = pre(s, 'Edit', { file_path: path.join(B, 'x') }, B);
  assert.equal(out.hookSpecificOutput.permissionDecision, 'ask');
});

test('R1: a worktree path counts as the same repo', () => {
  assert.equal(findRepo(path.join(WT, 'lib', 'a.dart')), A);
  const s = session();
  assert.equal(pre(s, 'Edit', { file_path: path.join(WT, 'a.txt') }), null);
  const s2 = session();
  assert.equal(pre(s2, 'Edit', { file_path: path.join(A, 'a.txt') }, WT), null);
});

test('R1 off in the team config stays silent', () => {
  fs.writeFileSync(path.join(A, '.claude', 'coach.json'), JSON.stringify({ off: ['R1'] }));
  try {
    assert.equal(pre(session(), 'Edit', { file_path: path.join(B, 'x') }), null);
  } finally {
    fs.unlinkSync(path.join(A, '.claude', 'coach.json'));
  }
});

test('R1b tells on a Bash write into another repo', () => {
  const s = session();
  const out = pre(s, 'Bash', { command: `sed -i 's/a/b/' ${path.join(B, 'lib', 'x.dart')}` });
  assert.ok(out.systemMessage.includes('R1b'));
  assert.equal(out.hookSpecificOutput.permissionDecision, undefined);
  assert.equal(pre(s, 'Bash', { command: `echo hi > ${path.join(B, 'y')}` }), null, 'once per repo');
  for (const cmd of [`echo x | tee ${B}/f`, `git -C ${B} commit -m "x"`, `cd ${B} && echo x > f.txt`, `cd "${B}" && git push`,
    'cd ../repo-b && git commit -m x', `sed -i -e '/a/d' -e '/b/d' ${B}/f.txt`]) {
    assert.ok(pre(session(), 'Bash', { command: cmd })?.systemMessage.includes('R1b'), cmd);
  }
});

test('R1b: cp, mv, rm, mkdir and touch into another repo', () => {
  for (const cmd of [`cp a.txt ${B}/lib/`, `mv ${A}/x ${B}/y`, `cp -t ${B} a b`, `rm -f ${B}/x`, `mkdir -p ${B}/new/dir`, `touch ${B}/t`]) {
    assert.ok(bashWriteTargets(cmd, A).some((p) => p.startsWith(B)), cmd);
  }
  for (const cmd of [`cp ${B}/x ${A}/y`, `mkdir -m 755 ${A}/d`]) {
    assert.ok(!bashWriteTargets(cmd, A).some((p) => p.startsWith(B)), cmd);
  }
});

test('PowerShell: the shell rules apply to the PowerShell tool too', () => {
  const ps = (cmd) => pre(session(), 'PowerShell', { command: cmd });
  assert.match(ps(`Set-Content -Path "${B}/x.txt" -Value 'hi'`).systemMessage, /R1b/);
  assert.match(ps(`Set-Location ${B}; git commit -m x -- a`).systemMessage, /R1b/);
  assert.match(ps(`Copy-Item a.txt -Destination ${B}`).systemMessage, /R1b/);
  assert.match(ps(`"x" | Out-File ${B}/o.txt`).systemMessage, /R1b/);
  assert.equal(ps('git add -A').hookSpecificOutput.permissionDecision, 'ask');
  assert.match(ps('Get-Content big.json').systemMessage, /R4/);
  assert.equal(ps('Get-Content big.json -Tail 20'), null);
  assert.equal(ps(`Get-ChildItem ${B}`), null);
  assert.deepEqual(bashWriteTargets('Set-Content "C:\\a\\repo-b\\x.txt" v', null, true), ['C:\\a\\repo-b\\x.txt']);
});

test('a state file from an older version still works', () => {
  const s = session();
  fs.mkdirSync(path.join(root, 'state'), { recursive: true });
  fs.writeFileSync(path.join(root, 'state', `${s}.json`), JSON.stringify({ firstCwd: A, repo: A }));
  assert.equal(pre(s, 'Edit', { file_path: path.join(B, 'x') }).hookSpecificOutput.permissionDecision, 'ask');
});

test('R1b: a shell left in another repo by an earlier cd counts', () => {
  const s = session();
  pre(s, 'Bash', { command: 'git status' });
  assert.ok(pre(s, 'Bash', { command: 'git commit -m x -- lib/a.dart' }, B)?.systemMessage.includes('R1b'));
});

test('R1b stays silent on reads and on writes at home', () => {
  for (const cmd of [`grep -rn foo ${B}`, `cat ${B}/x > ${A}/copy`, `git -C ${B} log --oneline`, `git -C ${B} branch -a`, `git -C ${B} stash list`,
    'echo x > notes.txt', `ls ${B} 2>&1 >/dev/null`, `sed -n '1,5p' ${B}/f`, `sed -i -e '/a/d' ${A}/f`]) {
    assert.equal(pre(session(), 'Bash', { command: cmd }), null, cmd);
  }
});

test('R2 asks on blanket staging, every time, and not on explicit pathspecs', () => {
  for (const cmd of ['git add -A', 'git add .', 'git add --all && git commit -m x', 'git commit -am "fix"', 'git commit -a -m x', `git -C ${A} add -A`]) {
    assert.equal(pre(session(), 'Bash', { command: cmd })?.hookSpecificOutput.permissionDecision, 'ask', cmd);
  }
  const s = session();
  pre(s, 'Bash', { command: 'git add -A' });
  assert.equal(pre(s, 'Bash', { command: 'git add -A' })?.hookSpecificOutput.permissionDecision, 'ask', 'asks again');
  for (const cmd of ['git add lib/a.dart', 'git add -A lib/', 'git commit -m "add -A later"', 'git commit --amend --no-edit', 'git commit -m x -- a.txt', 'git status']) {
    assert.equal(blanketGit(cmd), false, cmd);
  }
});

test('R3 tells past 15 reads into one other repo, once', () => {
  const s = session();
  const outs = [];
  for (let i = 0; i < 17; i++) outs.push(pre(s, i % 2 ? 'Grep' : 'Read', i % 2 ? { pattern: 'x', path: B } : { file_path: path.join(B, `f${i}`) }));
  assert.deepEqual(outs.slice(0, 15), Array(15).fill(null));
  assert.match(outs[15].systemMessage, /R3/);
  assert.equal(outs[16], null);
});

test('R3 limit from the user config', () => {
  fs.writeFileSync(path.join(HOME, '.claude', 'coach.json'), JSON.stringify({ R3: { limit: 2 } }));
  try {
    const s = session();
    pre(s, 'Read', { file_path: path.join(B, 'a') });
    pre(s, 'Read', { file_path: path.join(B, 'b') });
    assert.match(pre(s, 'Read', { file_path: path.join(B, 'c') }).systemMessage, /R3/);
  } finally {
    fs.unlinkSync(path.join(HOME, '.claude', 'coach.json'));
  }
});

test('R4 tells on cat of a file over 100 KB, not on a small one', () => {
  const s = session();
  assert.match(pre(s, 'Bash', { command: 'cat big.json' }).systemMessage, /R4/);
  assert.equal(pre(s, 'Bash', { command: `less ${path.join(A, 'big.json')}` }), null, 'once per file');
  assert.equal(pre(session(), 'Bash', { command: 'cat small.txt' }), null);
  assert.equal(pre(session(), 'Bash', { command: 'cat big.json | head -20' }), null, 'piped');
  assert.equal(pre(session(), 'Bash', { command: 'cat big.json > /dev/null' }), null, 'redirected');
});

test('R5 tells at the 25th Figma screenshot or use_figma', () => {
  const s = session();
  for (let i = 0; i < 24; i++) assert.equal(pre(s, i % 2 ? 'mcp__figma__use_figma' : 'mcp__figma__get_screenshot', {}), null);
  assert.match(pre(s, 'mcp__figma__get_screenshot', {}).systemMessage, /R5/);
});

test('ignored paths stay silent', () => {
  fs.writeFileSync(path.join(HOME, '.claude', 'coach.json'), JSON.stringify({ ignore: [B] }));
  try {
    assert.equal(pre(session(), 'Edit', { file_path: path.join(B, 'x') }), null);
  } finally {
    fs.unlinkSync(path.join(HOME, '.claude', 'coach.json'));
  }
});

test('every warning given is logged, with no file content', () => {
  const log = fs.readFileSync(path.join(HOME, '.claude', 'coach-log.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(log.some((e) => e.rule === 'R1' && e.repo === 'repo-a' && e.target === 'repo-b'));
  assert.ok(log.every((e) => !('command' in e) && !('file_path' in e)));
});

test('broken input exits 0 and prints nothing', () => {
  assert.equal(hook(COACH, '{not json'), null);
  assert.equal(hook(COACH, ''), null);
  assert.equal(hook(CTX, '{not json'), null);
});

test('Windows-style paths parse', () => {
  assert.equal(expand('C:\\Users\\a\\repo\\lib\\x.dart'), 'C:\\Users\\a\\repo\\lib\\x.dart');
  assert.deepEqual(bashWriteTargets('sed -i "s/a/b/" "C:\\Users\\a\\repo-b\\x.dart"'), ['C:\\Users\\a\\repo-b\\x.dart']);
  assert.deepEqual(bashWriteTargets('echo x > C:/Users/a/repo-b/y.txt'), ['C:\\Users\\a\\repo-b\\y.txt']);
  const fake = new Set(['C:\\Users\\a\\repo-b', 'C:\\Users\\a\\repo-b\\.git', 'C:\\Users\\a', 'C:\\Users', 'C:\\']);
  const io = { exists: (p) => fake.has(p), isDir: () => true, read: () => '', real: (p) => p };
  assert.equal(findRepo('C:\\Users\\a\\repo-b\\lib\\new.dart', io), 'C:\\Users\\a\\repo-b');
});

test('a heredoc body is data, not commands', () => {
  assert.equal(blanketGit("git commit -F - <<'EOF'\ngit add -A\nEOF"), false);
  assert.equal(blanketGit('cat <<-EOF > notes.txt\n\tgit commit -a\n\tEOF\ngit add -A'), true, 'a command after the body counts');
  assert.deepEqual(bashWriteTargets(`cat <<EOF > ${B}/f\nhi > ${A}/x\nEOF`, A), [`${B}/f`]);
  assert.equal(blanketGit('cat <<< "git add -A"'), false, 'a here-string is one word');
});

test('tokenize keeps quoted text whole and splits on operators', () => {
  const segs = tokenize(`git commit -m "a && b" && echo 'x; y' 2>&1 | tee out.txt`);
  assert.equal(segs.length, 3);
  assert.deepEqual(segs[0].map((t) => t.w), ['git', 'commit', '-m', 'a && b']);
});

test('context-size warns once past the limit', () => {
  const t = path.join(root, 'transcript.jsonl');
  const usage = (k) => JSON.stringify({ type: 'assistant', message: { usage: { input_tokens: 10, cache_read_input_tokens: k * 1000, cache_creation_input_tokens: 0 } } });
  fs.writeFileSync(t, `${usage(100)}\n`);
  const s = session();
  const input = { session_id: s, hook_event_name: 'UserPromptSubmit', cwd: A, transcript_path: t, prompt: 'x' };
  assert.equal(hook(CTX, input), null, '100k is under the limit');
  fs.appendFileSync(t, `${usage(130)}\n{"type":"user"}\n`);
  const out = hook(CTX, input);
  assert.match(out.systemMessage, /130k/);
  assert.match(out.hookSpecificOutput.additionalContext, /130k/);
  assert.match(out.hookSpecificOutput.additionalContext, /"\/clear"/, 'the ready line for a finished task');
  assert.match(out.hookSpecificOutput.additionalContext, /\/compact keep:/, 'the ready line mid-task');
  assert.equal(hook(CTX, input), null, 'only once');
});

test('speed: 20 runs, each under 100 ms on average', () => {
  const start = process.hrtime.bigint();
  for (let i = 0; i < 20; i++) pre(session(), 'Edit', { file_path: path.join(B, 'lib', `s${i}.dart`) });
  const ms = Number(process.hrtime.bigint() - start) / 1e6 / 20;
  assert.ok(ms < 100, `${ms.toFixed(1)} ms a run`);
});

test.after(() => fs.rmSync(root, { recursive: true, force: true }));
