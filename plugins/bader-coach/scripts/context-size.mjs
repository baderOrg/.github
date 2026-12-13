#!/usr/bin/env node
// bader-coach: a UserPromptSubmit hook that says when a session has grown too big.
//
// Why: every request re-sends the whole conversation, so cost is turns x context. Measured on the
// Bader chats (2026-12-11): sessions average 180k to 290k tokens per turn, while a fresh one starts
// near 55k. Finishing a request and starting a new session is the biggest saving there is.
//
// It reads transcript_path from the hook input and takes the last assistant usage in it. When
// input + cache read + cache write passes the limit (config "context": {"limit": N}, or the
// CONTEXT_WARN_TOKENS variable, default 120000) it warns once per session: the user sees a
// systemMessage and Claude gets the instruction: end the reply with one ready line, /clear when the
// task is finished or a /compact with a keep/drop list in the middle of one. Below the limit it prints nothing. Fail open.

import fs from 'node:fs';
import { loadState, saveState, loadConfig, logFire, readStdin } from './coach.mjs';

const TAIL_BYTES = 4 * 1024 * 1024; // the last usage is near the end; never read a whole big log

export function lastContext(file) {
  let text;
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size, TAIL_BYTES);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      text = buf.toString('utf8');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.includes('"usage"')) continue;
    let rec;
    try { rec = JSON.parse(line); } catch { continue; }
    if (rec.type !== 'assistant') continue;
    const u = rec.message?.usage;
    if (u) return (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
  }
  return null;
}

export function check(input) {
  if (!input?.transcript_path) return null;
  const state = loadState(input.session_id, input.cwd);
  const cfg = loadConfig(state.repo);
  if (cfg.off.includes('CTX')) return null;
  const asked = Number(process.env.CONTEXT_WARN_TOKENS || cfg.context.limit);
  const limit = Number.isFinite(asked) && asked > 0 ? asked : 120000;
  if (state.given['CTX:session']) return null;
  const ctx = lastContext(input.transcript_path);
  if (ctx === null || ctx < limit) {
    if (state.isNew) saveState(input.session_id, state);
    return null;
  }
  state.given['CTX:session'] = 1;
  saveState(input.session_id, state);
  logFire({ rule: 'CTX', level: 'tell', tokens: ctx });
  const k = Math.floor(ctx / 1000);
  return {
    systemMessage: `bader-coach: الـ context وصل ${k}k token، وكل رسالة بتبعته كله من الأول. خلّص الطلب ده، وبعده /clear (أو /compact لو المهمة لسه في النص).`,
    hookSpecificOutput: {
      hookEventName: 'UserPromptSubmit',
      additionalContext: `Context is ${k}k tokens; every turn re-sends all of it. Finish this request, update the session ledger or the repo's handoff if one is kept, and make the LAST line of your reply, in the user's language, one ready line: when the task is finished, "/clear" (what matters is saved); in the middle of a task, "/compact keep: decisions, open, deferred; drop: tool output, logs, file dumps".`,
    },
  };
}

try {
  const out = check(JSON.parse(await readStdin()));
  if (out) process.stdout.write(JSON.stringify(out));
} catch { /* fail open */ }
process.exitCode = 0;
