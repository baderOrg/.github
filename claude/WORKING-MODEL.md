<!-- MARKED COPY. The source is plugins/team-workflow/docs/working-model.md in
baderOrg/flutter-shared-architecture (a private repo of this organization): change it there first,
then copy it here below this line. -->
# The working model

How one person runs a long piece of work with this plugin. Nothing here is a command: the plan file
stays the one source.

1. **The planner chat.** Its state is the plan file: `## Tasks` (checkboxes) and `## Next`. Each step
   runs in its own chat, and `/clear` goes between steps, so no step inherits another's context.
2. **The hand-off is one line:** `Execute step N of <plan path>; run its acceptance commands; stop at its end`.
   So each plan step carries its files, the approved wording and its acceptance commands. There is no
   prompt file and no extra command.
3. **Sonnet executes.** The chat starts on `opusplan`: Opus in plan mode, Sonnet otherwise.
4. **Review.** A step with a design choice, or more than one file, gets ONE review: `$review-brief` in a
   FRESH chat on `/model opus` (not plan mode: plan mode can write only its own plan file, so the
   reviewer could not write findings into the brief), then `$review-brief --apply` in the planner chat.
   A one-file edit with no design choice gets none. The command runs in the planner or step chat; the
   fresh chat only pastes the printed line. The Stop gate still asks for an in-chat
   `Review pass N: new findings 0` on a step that changed 2+ files, before the brief. The gate's own
   "review in plan mode" Opus check (`hooks/work-review-gate.mjs`) is the in-chat path; the brief's
   reviewer chat is not in plan mode.
5. **Checks are scripts first, reviewers second.** Every review pass runs a script, a test or a grep
   (see the `team-workflow` plugin › `skills/review-changes/angles.md`); a pass with no check run is a re-read.
6. **Why it is shaped this way** (evidence searched 2026-12-20):
   - A review in a fresh context beats one in the same session, and repeating a same-session review
     adds little (Cross-Context Review, arXiv 2603.12123 and 2603.16244). ❓ Preprints, preliminary numbers.
   - A model does not reliably correct its own reasoning without outside feedback (Huang et al.,
     arXiv 2310.01798). ❓ Paper level, not a field measurement.
   - Postmortem action items include prevent items, and they are tracked or forgotten (Google SRE
     Workbook, ch. 10, sre.google/workbook/postmortem-culture). So a finding class seen twice becomes a
     check or an angle.
   - The named-angle list has no source. ❓ Hypothesis, measured after a week.
