# How to measure a test session

This is the measurement method for a `ux-testing` session. The goal is to find where BlueMeld is
confusing or slow for each role, especially for a junior hunter, and to write it up so the team can
act on it. Run the story from `script/`; record what this file describes.

## What to record per step

A "step" is one goal from a role's script file (for example "get the beacon lines onto your board
as evidence, with the events they show"). For each step the participant attempts, the observer
fills one row of `templates/session-log.csv`:

| Field | How to record it |
|---|---|
| **success** | `yes` (did it unaided), `help` (did it, but only after a hint), or `no` (gave up or ran out of time). |
| **time on task** | Wall-clock seconds from the moment the participant starts the step to the moment they finish or give up. Record `start` and `end` as clock times; the sheet's duration is `end − start`. |
| **SEQ** | The Single Ease Question, asked **immediately after each step**, read verbatim: *"Overall, how difficult or easy was that task?"* Answer on a 1–7 scale where **1 = Very difficult** and **7 = Very easy**. Record the number only. |
| **errors** | Count and name each wrong action: a wrong button, a wrong screen, a wrong field, a dead end they backed out of, a server refusal (an error toast), a mis-tag. One line each in the notes; the count goes in `errors`. |
| **hints** | Count the hints given, and write what each one was. A hint is any facilitator nudge beyond the written goal. The first hint turns a `yes` into `help`. |
| **notes** | Verbatim think-aloud quotes, where they looked first, what they expected, and what surprised them. |

Record the **view** the participant is in (`simple` or `advanced`) on every row — it is the main
thing we compare (see "What to compare" below).

## The think-aloud, without leading

Ask the participant to **think aloud**: "Say what you're looking at, what you're trying to do, and
what you expect to happen — as if narrating for someone behind you." Then stay quiet. When they go
silent, prompt with neutral, non-leading questions only:

- "What are you looking at now?"
- "What are you trying to do?"
- "What did you expect to happen there?"
- "What would you do next?"
- "You paused — what's going through your mind?"

Never name the control, point at it, or ask "did you see the X button?" — that destroys the
measurement. If the participant is truly stuck and the step can't continue, give the smallest hint
that unblocks them, record it as a hint, and mark the step `help` (or `no` if they still can't).
Only step in for a real blocker, not for slowness.

## SUS at the end of a session

After the last step, each participant fills in the **System Usability Scale**
(`templates/sus.md`): 10 statements, each answered 1 (Strongly disagree) to 5 (Strongly agree).
The 10 standard items and how to score them are in that template. In short: odd items are positive
and even items are negative; subtract 1 from each odd item's score and subtract each even item's
score from 5, sum the ten adjusted scores (0–40), and multiply by 2.5 for a 0–100 SUS score. Record
each participant's score with their role and view.

## Severity (Nielsen, 0–4)

Rate every finding on Nielsen's usability-severity scale:

- **0 — not a problem.** Disagree that this is a usability problem at all.
- **1 — cosmetic.** Need not be fixed unless extra time is available.
- **2 — minor.** Fixing it is low priority.
- **3 — major.** Important to fix; high priority.
- **4 — catastrophe.** Imperative to fix before release.

Severity combines **frequency** (how many participants hit it), **impact** (how hard it was to get
past), and **persistence** (whether it keeps tripping the same person). A junior hunter hitting a
wall in the simpler view is usually worse than a senior hunter's cosmetic gripe.

## Rolling results into findings

After the session, the facilitator and observers turn the raw notes into findings
(`templates/findings.md`), one per distinct problem:

1. **Group** the session-log rows and quotes by the thing that went wrong (not by step). Several
   participants struggling with the same control is one finding, not many.
2. For each finding, write the **screen and control**, **what happened**, **what they expected**,
   **how many of N participants** hit it, the **steps** it appeared on, and representative **quotes**.
3. Assign a **severity** (above). Note whether it was **simple-view only**, **advanced only**, or
   **both**.
4. Propose a **fix** if one is obvious; otherwise mark it "needs design".
5. Attach the **numbers**: median time on task and median SEQ for the step(s), and the SUS spread.

A step with success `no` or `help` for most participants, or a median SEQ at or below 3, or a long
median time, is a finding even if nobody complained out loud.

## What to compare across sessions

The stories are built to support these comparisons. Keep the `view` and `role` columns clean so the
comparisons are possible.

- **Simpler view vs advanced tools on.** The headline comparison. Run the same early steps (for
  story 01, a hunter's first 30 minutes) once with a new member in the **simpler view** and once
  with "Show advanced tools" on. Compare success, time on task, SEQ, and the number of hints for
  each step. The simpler view should not cost success or speed on the core path (collect → tag →
  timeline → report); if it does, that is a major finding.
- **Junior vs senior hunter.** The new member against an experienced one, same view. Where does the
  gap open — tagging, events, the TTP report, submission?
- **With the "what's next" strip vs without** (admin toggle off). Does the strip change where
  people go first, and how often they ask for a hint?
- **The step-by-step TTP report vs the full form.** For the "report a technique" steps, compare the
  two drawer modes on completion and SEQ.
- **Role to role.** Hunter, Intel, Management, and Gold each run their own path; compare SUS and the
  count of major findings per role, to see which area needs the most work.
- **Across the three stories.** The same role in story 01, 02, and 03 meets different settings and
  labels; a problem that shows up in all three is a core problem, not a story quirk.

Record enough that a reader who wasn't there can see the comparison: always the `view`, the `role`,
and the `story`.
