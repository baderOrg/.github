#!/usr/bin/env node
// bader-coach: a PreToolUse hook that warns when Claude is used the costly or the wrong way.
//
// Rules (README.md has the full table and the reasons):
//   R1  Edit/Write/NotebookEdit on a file in another repo than the session's first cwd   -> ask
//   R1b a Bash or PowerShell command that writes into another repo                        -> tell
//   R2  git add -A (no pathspec), git add ., git commit -a                                -> ask
//   R3  more than N Read/Grep calls into one other repo                                   -> tell
//   R4  cat/less/type/Get-Content of one file over N KB                                   -> tell
//   R5  N or more get_screenshot/use_figma calls                                          -> tell
//
// Config, last one wins: DEFAULTS, then ~/.claude/coach.json (user), then
// <session repo>/.claude/coach.json (team). Shape: {"off": ["R3"], "R3": {"limit": 30}, "ignore": ["~/x"]}.
// State: <os tmpdir>/claude-coach-<user>/<session_id>.json. A tell is given once per session per subject;
// R1 asks until an edit in that repo runs (PostToolUse marks it), R2 asks every time.
// Every warning given appends one line to ~/.claude/coach-log.jsonl (date, rule, repos; no file content).
// Fail open: any error prints nothing and exits 0. No child processes, no dependencies.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULTS = {
  off: [],
  ignore: [],
  R3: { limit: 15 },
  R4: { kb: 100 },
  R5: { limit: 25, rules: '' },
  context: { limit: 150000 },
};

const STATE_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);
const GIT_WRITE = new Set(['add', 'commit', 'push', 'merge', 'rebase', 'reset', 'checkout', 'switch',
  'stash', 'apply', 'am', 'cherry-pick', 'revert', 'rm', 'mv', 'restore', 'pull']);

// ---------- environment (overridable in tests) ----------

export function homeDir() {
  return process.env.COACH_HOME || os.homedir();
}

function stateDir() {
  if (process.env.COACH_STATE_DIR) return process.env.COACH_STATE_DIR;
  let user = 'user';
  try { user = os.userInfo().username.replace(/[^A-Za-z0-9_.-]/g, '_') || user; } catch { /* keep default */ }
  return path.join(os.tmpdir(), `claude-coach-${user}`);
}

export const IO = {
  exists: (p) => { try { fs.statSync(p); return true; } catch { return false; } },
  isDir: (p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } },
  read: (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } },
  real: (p) => { try { return fs.realpathSync.native(p); } catch { return p; } },
  size: (p) => { try { const s = fs.statSync(p); return s.isFile() ? s.size : -1; } catch { return -1; } },
};

// ---------- paths ----------

const WIN_ABS = /^[A-Za-z]:[\\/]|^\\\\/;

export function pathFor(p) {
  return WIN_ABS.test(p) ? path.win32 : path;
}

export function isAbs(p) {
  return typeof p === 'string' && (p.startsWith('/') || WIN_ABS.test(p) || p === '~' || p.startsWith('~/'));
}

export function expand(p, base) {
  if (!p) return p;
  if (p === '~' || p.startsWith('~/')) p = path.join(homeDir(), p.slice(1));
  // Git Bash on Windows writes C:\x as /c/x.
  if (process.platform === 'win32' && /^\/[A-Za-z]\//.test(p)) p = `${p[1]}:\\${p.slice(3)}`;
  const P = pathFor(p);
  if (P.isAbsolute(p)) return P.normalize(p);
  return base ? pathFor(base).resolve(base, p) : p;
}

function same(a, b) {
  if (!a || !b) return false;
  return WIN_ABS.test(a) || process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function under(p, dir) {
  if (!p || !dir) return false;
  const P = pathFor(dir);
  const rel = P.relative(dir, p);
  return rel === '' || (!rel.startsWith('..') && !P.isAbsolute(rel));
}

// The repo that holds a path: walk up to a `.git`. A worktree's `.git` file points at
// <main>/.git/worktrees/<name>, so a worktree counts as its main repo. A new file maps to its
// nearest existing parent. Returns null outside any repo.
export function findRepo(p, io = IO) {
  if (!p) return null;
  const P = pathFor(p);
  let dir = P.resolve(p);
  while (!io.exists(dir)) {
    const up = P.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
  dir = io.real(dir);
  for (;;) {
    const g = P.join(dir, '.git');
    if (io.exists(g)) {
      if (io.isDir(g)) return dir;
      const m = /gitdir:\s*(.+)/.exec(io.read(g));
      if (m) {
        let gd = m[1].trim();
        if (!pathFor(gd).isAbsolute(gd)) gd = P.resolve(dir, gd);
        const i = gd.replace(/\\/g, '/').lastIndexOf('/worktrees/');
        if (i > 0) return pathFor(gd).dirname(gd.slice(0, i));
      }
      return dir;
    }
    const up = P.dirname(dir);
    if (up === dir) return null;
    dir = up;
  }
}

export function ignored(p, cfg) {
  const h = homeDir();
  // COACH_DEFAULT_IGNORE replaces the built-in list (tests set it, because their fixtures live in tmp).
  const builtIn = process.env.COACH_DEFAULT_IGNORE !== undefined
    ? process.env.COACH_DEFAULT_IGNORE.split(path.delimiter).filter(Boolean)
    : [os.tmpdir(), '/tmp', path.join(h, '.claude'), path.join(h, '.config')];
  const roots = [...builtIn, ...(cfg.ignore || []).map((x) => expand(x))];
  return roots.some((r) => under(p, r));
}

// ---------- shell parsing (enough for the rules, not a full shell) ----------

// Splits a command into segments (on && || ; | & and newlines). Each segment is a list of
// {w: word} and {op: '>'} (an output redirect; the next word is its target); a segment followed
// by a pipe carries `pipe: true`. A bash heredoc body (`<<EOF` ... `EOF`) is skipped: it is data
// for the command, not commands.
export function tokenize(cmd, ps = false) {
  const esc = ps ? '`' : '\\';
  const segs = [[]];
  const heredocs = [];
  let cur = '';
  let has = false;
  let q = null;
  const seg = () => segs[segs.length - 1];
  const push = () => { if (has) seg().push({ w: cur }); cur = ''; has = false; };
  for (let i = 0; i < cmd.length; i++) {
    const c = cmd[i];
    const n = cmd[i + 1];
    if (q) {
      if (c === q) q = null;
      else if (c === esc && q === '"' && n !== undefined && (ps || '"\\$`'.includes(n))) { cur += n; i++; }
      else cur += c;
      continue;
    }
    if (c === '"' || c === "'") { q = c; has = true; continue; }
    if (c === esc && n !== undefined && (ps || /[\s"'\\;&|<>]/.test(n))) { cur += n; has = true; i++; continue; }
    if (/\s/.test(c) && c !== '\n') { push(); continue; }
    if (!ps && c === '<' && n === '<' && cmd[i + 2] !== '<') {
      push();
      let j = i + 2;
      const strip = cmd[j] === '-';
      if (strip) j++;
      while (cmd[j] === ' ' || cmd[j] === '\t') j++;
      let d = '';
      while (j < cmd.length && !/[\s;&|<>()]/.test(cmd[j])) { if (!`"'\\`.includes(cmd[j])) d += cmd[j]; j++; }
      if (d) heredocs.push({ d, strip });
      i = j - 1;
      continue;
    }
    if (c === '\n' || c === ';' || c === '|' || (c === '&' && n !== '>')) {
      if (c === '\n' && heredocs.length) {
        let j = i + 1;
        for (const h of heredocs) {
          while (j < cmd.length) {
            let e = cmd.indexOf('\n', j);
            if (e < 0) e = cmd.length;
            const line = cmd.slice(j, e);
            j = e + 1;
            if ((h.strip ? line.replace(/^\t+/, '') : line) === h.d) break;
          }
        }
        heredocs.length = 0;
        i = Math.min(j, cmd.length) - 1;
      }
      push();
      const pipe = c === '|' && n !== '|';
      if ((c === '|' || c === '&') && n === c) i++;
      if (seg().length) { if (pipe) seg().pipe = true; segs.push([]); }
      continue;
    }
    if (c === '>' || (c === '&' && n === '>')) {
      if (c === '&') i++;
      if (/^(\d+|\*)$/.test(cur)) { cur = ''; has = false; } else push();
      if (cmd[i + 1] === '>') i++;
      if (cmd[i + 1] === '&') { // 2>&1: a fd, not a file
        i++;
        while (/\d/.test(cmd[i + 1] || '')) i++;
        continue;
      }
      seg().push({ op: '>' });
      continue;
    }
    if (c === '<') { push(); seg().push({ op: '<' }); continue; }
    cur += c;
    has = true;
  }
  push();
  return segs.filter((s) => s.length);
}

// One segment as {cmd, args, redirects}: env assignments and sudo dropped, the input redirect's
// file dropped, output redirect targets collected.
function shape(segment) {
  const words = [];
  const redirects = [];
  for (let i = 0; i < segment.length; i++) {
    const t = segment[i];
    if (t.op) {
      const nx = segment[i + 1];
      if (nx && nx.w !== undefined) { if (t.op === '>') redirects.push(nx.w); i++; }
      continue;
    }
    words.push(t.w);
  }
  while (words.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]) || words[0] === 'sudo')) words.shift();
  return { cmd: words[0] || '', args: words.slice(1), redirects, pipe: Boolean(segment.pipe) };
}

function gitParts(args) {
  let dir = null;
  let i = 0;
  while (i < args.length && args[i].startsWith('-')) {
    if (args[i] === '-C') { dir = args[i + 1]; i += 2; continue; }
    if (args[i] === '-c') { i += 2; continue; }
    i++;
  }
  return { dir, sub: args[i] || '', rest: args.slice(i + 1) };
}

const base = (c) => c.replace(/\\/g, '/').split('/').pop().toLowerCase().replace(/\.exe$/, '');
const CD = new Set(['cd', 'chdir', 'pushd', 'set-location', 'sl', 'push-location']);
// Commands whose operands are all written: rm, touch, mkdir and their PowerShell names.
const WRITE_ALL = new Set(['rm', 'rmdir', 'touch', 'mkdir', 'remove-item', 'ri', 'del', 'erase', 'rd', 'new-item', 'ni', 'md']);
// Commands whose first operand (or -Path/-FilePath/-LiteralPath) is written.
const WRITE_FIRST = new Set(['set-content', 'sc', 'add-content', 'ac', 'out-file', 'clear-content', 'clc']);
// Commands whose last operand (or -Destination) is written.
const WRITE_LAST = new Set(['cp', 'mv', 'copy', 'move', 'copy-item', 'cpi', 'move-item', 'mi', 'rename-item', 'rni', 'ren']);
const PATH_PARAMS = /^-(path|filepath|literalpath|destination)$/i;
const VALUE_PARAMS = /^-(value|encoding|itemtype|name|newname|filter|include|exclude|width|delimiter|t|m|mode)$/i;

// Positional operands, skipping flags and the values of known named parameters.
function operands(args) {
  const named = [];
  const pos = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (PATH_PARAMS.test(a)) { if (args[i + 1] !== undefined) named.push(args[i + 1]); i++; continue; }
    if (VALUE_PARAMS.test(a)) { i++; continue; }
    if (a.startsWith('-')) continue;
    pos.push(a);
  }
  return { named, pos };
}

// R2: a blanket stage or commit.
export function blanketGit(cmd, ps = false) {
  for (const s of tokenize(cmd, ps)) {
    const { cmd: c, args } = shape(s);
    if (base(c) !== 'git') continue;
    const { sub, rest } = gitParts(args);
    if (sub === 'add') {
      const specs = rest.filter((a) => !a.startsWith('-'));
      if (specs.includes('.')) return true;
      if (rest.some((a) => a === '-A' || a === '--all') && !specs.length) return true;
    }
    if (sub === 'commit') {
      for (let i = 0; i < rest.length; i++) {
        const a = rest[i];
        if (a === '-m' || a === '-F' || a === '-C' || a === '-c') { i++; continue; }
        if (a === '--all' || /^-[A-Za-z]*a[A-Za-z]*$/.test(a)) return true;
      }
    }
  }
  return false;
}

// R1b: the paths a command writes into. Relative paths resolve against a `cd <dir> &&` before
// them, else against the shell's current folder (cwd), which a cd in an earlier call may have moved.
export function bashWriteTargets(cmd, cwd, ps = false) {
  const out = [];
  let cdDir = cwd || null;
  const add = (p) => {
    if (!p) return;
    if (isAbs(p)) out.push(expand(p));
    else if (cdDir) out.push(expand(p, cdDir));
  };
  for (const s of tokenize(cmd, ps)) {
    const { cmd: c, args, redirects } = shape(s);
    const name = base(c);
    if (CD.has(name)) {
      const { named, pos } = operands(args);
      const d = named[0] || pos[0];
      if (d && d !== '-') cdDir = expand(d, cdDir);
      continue;
    }
    redirects.forEach(add);
    if (name === 'tee' || name === 'tee-object') args.filter((a) => !a.startsWith('-')).forEach(add);
    if (WRITE_ALL.has(name)) { const { named, pos } = operands(args); [...named, ...pos].forEach(add); }
    if (WRITE_FIRST.has(name)) { const { named, pos } = operands(args); add(named[0] || pos[0]); }
    if (WRITE_LAST.has(name)) {
      const { named, pos } = operands(args);
      const dest = args.findIndex((a) => /^(-destination|-t|--target-directory)$/i.test(a));
      if (dest >= 0) add(args[dest + 1]);
      else if (pos.length > 1) add(pos[pos.length - 1]);
      else if (!named.length && pos.length === 1 && (name === 'rename-item' || name === 'rni' || name === 'ren')) add(pos[0]);
    }
    if (name === 'sed' && args.some((a) => a === '--in-place' || /^-[A-Za-z]*i/.test(a) || a.startsWith('--in-place='))) {
      sedFiles(args).forEach(add);
    }
    if (name === 'git') {
      const { dir, sub, rest } = gitParts(args);
      if (GIT_WRITE.has(sub) && !(sub === 'stash' && /^(list|show)$/.test(rest[0] || ''))) {
        if (dir) add(dir);
        else if (cdDir) out.push(cdDir);
      }
    }
  }
  return out.filter((p) => p && !p.startsWith('/dev/'));
}

// The file operands of a sed call: a script given by -e/-f is not one; with neither, the first
// operand is the script.
function sedFiles(args) {
  const files = [];
  let script = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-e' || a === '-f' || a === '--expression' || a === '--file') { script = true; i++; continue; }
    if (/^--(expression|file)=/.test(a)) { script = true; continue; }
    if (!a.startsWith('-')) files.push(a);
  }
  return script ? files : files.slice(1);
}

// R4: files cat or a pager dumps whole into the output. Piped or redirected output does not reach
// the context whole, so it is left out.
const DUMP = new Set(['cat', 'less', 'type', 'gc', 'get-content']);

export function dumpedFiles(cmd, cwd, ps = false) {
  const out = [];
  let cdDir = null;
  for (const s of tokenize(cmd, ps)) {
    const { cmd: c, args, redirects, pipe } = shape(s);
    const name = base(c);
    if (CD.has(name)) {
      const { named, pos } = operands(args);
      const d = named[0] || pos[0];
      if (d && d !== '-') cdDir = expand(d, cdDir || cwd);
      continue;
    }
    if (!DUMP.has(name) || pipe || redirects.length) continue;
    if (args.some((a) => /^-(head|tail|totalcount|first|last)$/i.test(a))) continue;
    const { named, pos } = operands(args);
    for (const a of [...named, ...pos]) out.push(expand(a, cdDir || cwd));
  }
  return out;
}

// ---------- config, state, log ----------

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}

export function loadConfig(repo) {
  const cfg = JSON.parse(JSON.stringify(DEFAULTS));
  const files = [path.join(homeDir(), '.claude', 'coach.json')];
  if (repo) files.push(pathFor(repo).join(repo, '.claude', 'coach.json'));
  for (const f of files) {
    const j = readJson(f);
    if (!j || typeof j !== 'object') continue;
    for (const [k, v] of Object.entries(j)) {
      if (k === 'off' || k === 'ignore') { if (Array.isArray(v)) cfg[k] = [...new Set([...cfg[k], ...v])]; }
      else if (k === 'on') { if (Array.isArray(v)) cfg.off = cfg.off.filter((r) => !v.includes(r)); }
      else if (v && typeof v === 'object' && !Array.isArray(v)) cfg[k] = { ...(cfg[k] || {}), ...v };
    }
  }
  return cfg;
}

function stateFile(sid) {
  return path.join(stateDir(), `${String(sid || 'nosession').replace(/[^A-Za-z0-9_-]/g, '_')}.json`);
}

function prune(dir) {
  try {
    const now = Date.now();
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      try { if (now - fs.statSync(p).mtimeMs > STATE_MAX_AGE_MS) fs.unlinkSync(p); } catch { /* next */ }
    }
  } catch { /* fail open */ }
}

export function loadState(sid, cwd) {
  const f = stateFile(sid);
  const s = readJson(f);
  if (s && typeof s === 'object' && !Array.isArray(s)) {
    if (!s.given || typeof s.given !== 'object') s.given = {};
    if (!s.counts || typeof s.counts !== 'object') s.counts = {};
    return s;
  }
  fs.mkdirSync(path.dirname(f), { recursive: true });
  prune(path.dirname(f));
  const first = cwd ? IO.real(cwd) : null;
  return { firstCwd: first, repo: first ? findRepo(first) : null, given: {}, counts: {}, isNew: true };
}

export function saveState(sid, s) {
  delete s.isNew;
  const f = stateFile(sid);
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s));
  fs.renameSync(tmp, f);
}

export function logFire(entry) {
  try {
    const f = path.join(homeDir(), '.claude', 'coach-log.jsonl');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, `${JSON.stringify({ ts: new Date().toISOString(), ...entry })}\n`);
  } catch { /* fail open */ }
}

const repoName = (r) => (r ? pathFor(r).basename(r) : '');

// ---------- the rules ----------

export const MESSAGES = {
  R1: (t, h) => `bader-coach (R1): الملف ده في ريبو ${t}، والجلسة دي مفتوحة على ${h}. شغل ${t} يتعمل في chat مفتوح على فولدره، عشان الـ CLAUDE.md والـ rules والـ MCP بتوعه يتحمّلوا والـ context يفضل صغير. تكمل هنا برضه؟`,
  R1b: (t, h) => `bader-coach (R1b): الأمر ده بيكتب في ريبو ${t}، والجلسة مفتوحة على ${h}. الأفضل تفتح chat على فولدر ${t}.`,
  R2: () => 'bader-coach (R2): قاعدة الشركة: الـ commit بـ pathspecs صريحة، من غير git add -A ولا git add . ولا git commit -a، عشان شغل تاني ما يدخلش في نفس الـ commit. تكمل برضه؟',
  R3: (t, n) => `bader-coach (R3): أكتر من ${n} قراءة من ريبو ${t} في الجلسة دي. لو الشغل هناك افتح chat على الريبو ده؛ ولو محتاج حقيقة واحدة اقراها بالـ path من مصدرها.`,
  R4: (f, kb) => `bader-coach (R4): الملف ${f} حجمه ${kb}KB، والـ cat/less بيدخله كله في الـ context. استخدم Read بـ offset/limit أو grep.`,
  R5: (n, rules) => `bader-coach (R5): ${n} نداء get_screenshot/use_figma في الجلسة دي، وكل screenshot بيكبّر الـ context.${rules ? ` راجع قواعد Figma في ${rules}.` : ''} فكّر تخلّص الخطوة وتبدأ جلسة جديدة.`,
};

// Returns the hook's JSON output, or null for silence.
//
// The ask rules are never marked as given by the ask itself, because the person may say no and
// Claude may try again. R1 is marked when the edit really ran (PostToolUse), so it asks once per
// repo per session after a yes. R2 asks every time.
export function run(input) {
  const event = input?.hook_event_name || 'PreToolUse';
  if (!input || (event !== 'PreToolUse' && event !== 'PostToolUse')) return null;
  const tool = input.tool_name || '';
  const ti = input.tool_input || {};
  const sid = input.session_id;
  const cwd = input.cwd || process.cwd();
  const state = loadState(sid, cwd);
  const cfg = loadConfig(state.repo);
  const on = (r) => !cfg.off.includes(r);
  const fired = [];
  // The first call of a session saves its first cwd, so a later cd does not move it.
  let dirty = Boolean(state.isNew);

  const fire = (rule, level, subject, msg, extra = {}) => {
    const key = `${rule}:${subject}`;
    if (state.given[key]) return;
    if (level === 'tell') { state.given[key] = 1; dirty = true; }
    fired.push({ rule, level, msg });
    logFire({ rule, level, repo: repoName(state.repo), ...extra });
  };
  const otherRepo = (p) => {
    if (!state.repo || !p || ignored(p, cfg)) return null;
    const r = findRepo(p);
    return r && !same(r, state.repo) ? r : null;
  };

  if (event === 'PostToolUse') {
    // The edit ran, so the person said yes to R1 for that repo (or no ask was needed).
    if (EDIT_TOOLS.has(tool)) {
      const r = otherRepo(expand(ti.file_path || ti.notebook_path, cwd));
      if (r && !state.given[`R1:${r}`]) { state.given[`R1:${r}`] = 1; dirty = true; }
    }
    if (dirty) saveState(sid, state);
    return null;
  }

  if (EDIT_TOOLS.has(tool) && on('R1')) {
    const p = expand(ti.file_path || ti.notebook_path, cwd);
    const r = otherRepo(p);
    if (r) fire('R1', 'ask', r, MESSAGES.R1(repoName(r), repoName(state.repo)), { target: repoName(r) });
  }

  if ((tool === 'Bash' || tool === 'PowerShell') && typeof ti.command === 'string') {
    const c = ti.command;
    const ps = tool === 'PowerShell';
    if (on('R1b')) {
      for (const p of bashWriteTargets(c, cwd, ps)) {
        const r = otherRepo(p);
        if (r) fire('R1b', 'tell', r, MESSAGES.R1b(repoName(r), repoName(state.repo)), { target: repoName(r) });
      }
    }
    if (on('R2') && blanketGit(c, ps)) fire('R2', 'ask', state.repo || cwd, MESSAGES.R2());
    if (on('R4')) {
      const limit = Number(cfg.R4.kb) * 1024;
      for (const f of dumpedFiles(c, cwd, ps)) {
        const size = IO.size(f);
        if (size > limit) fire('R4', 'tell', f, MESSAGES.R4(pathFor(f).basename(f), Math.round(size / 1024)));
      }
    }
  }

  if ((tool === 'Read' || tool === 'Grep') && on('R3')) {
    const p = expand(tool === 'Read' ? ti.file_path : (ti.path || cwd), cwd);
    const r = otherRepo(p);
    if (r) {
      const key = `R3:${r}`;
      state.counts[key] = (state.counts[key] || 0) + 1;
      dirty = true;
      const limit = Number(cfg.R3.limit);
      if (state.counts[key] > limit) fire('R3', 'tell', r, MESSAGES.R3(repoName(r), limit), { target: repoName(r) });
    }
  }

  if (/__(get_screenshot|use_figma)$/.test(tool) && on('R5')) {
    state.counts.R5 = (state.counts.R5 || 0) + 1;
    dirty = true;
    const limit = Number(cfg.R5.limit);
    if (state.counts.R5 >= limit) fire('R5', 'tell', 'session', MESSAGES.R5(state.counts.R5, cfg.R5.rules));
  }

  if (dirty) saveState(sid, state);
  if (!fired.length) return null;

  const hso = { hookEventName: 'PreToolUse' };
  const out = { hookSpecificOutput: hso };
  const asks = fired.filter((f) => f.level === 'ask');
  const tells = fired.filter((f) => f.level === 'tell');
  if (asks.length) {
    hso.permissionDecision = 'ask';
    hso.permissionDecisionReason = asks.map((f) => f.msg).join('\n');
  }
  if (tells.length) {
    out.systemMessage = tells.map((f) => f.msg).join('\n');
    hso.additionalContext = out.systemMessage;
  }
  return out;
}

export async function readStdin() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  return raw;
}

// Compared by file name: a full-path compare can miss on Windows (drive-letter case, short names),
// and a miss would turn the hook off without a word.
function isMain() {
  return path.basename(process.argv[1] || '') === path.basename(fileURLToPath(import.meta.url));
}

if (isMain()) {
  try {
    const out = run(JSON.parse(await readStdin()));
    if (out) process.stdout.write(JSON.stringify(out));
  } catch { /* fail open */ }
  process.exitCode = 0;
}
