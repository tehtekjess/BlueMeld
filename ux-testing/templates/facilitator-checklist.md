# Facilitator checklist

Work top to bottom. "Before" is done once, ahead of the session; "During" repeats per participant
and per step; "After" closes the session out.

## Before (about 45 minutes, ahead of time)

- [ ] Decide the run's purpose: **test** (measure) or **demo** (show). For a test, line up one
      observer per participant.
- [ ] Reset BlueMeld: either `docker compose down -v` then `up -d --build`, or pick a fresh org
      slug (see the top-level README, "Resetting between runs").
- [ ] Work through `setup/org.md` end to end:
  - [ ] `create-org` with the slug, admin email and the password from the file.
  - [ ] Every Admin -> Organization setting, with the exact control names and values listed.
  - [ ] Pipeline, action catalog, and any other admin step the file names.
  - [ ] Import `teams.csv` (Admin -> Workspaces -> Import CSV); confirm the team count and codes.
  - [ ] Import `users.csv` (Admin -> Users -> Import CSV); confirm "created" count and **no errors**.
- [ ] As a member of each team, import `env-<team>.csv` (Environment -> Import systems CSV ->
      review -> accept) and type the subnets, services, trusts and baselines from `env-<team>.md`.
- [ ] Have the Intel cell create the actors, indicators and bulletins marked "before play" in
      `intel.md`.
- [ ] Decide the simple-vs-advanced split: confirm the new member starts with **Show advanced
      tools off**, and that at least one other hunter has it on.
- [ ] Print or open: this checklist, each participant's role file from `script/`, `method.md`, a
      `session-log.csv` per observer, and a `sus.md` per participant.
- [ ] Load the artifacts so each is quick to hand over: open `artifacts/<team>/` for the right team,
      sorted by file name (the `T+hhmm` prefix is play order).
- [ ] Decide the stop rule: how long each participant gets per step before you offer a hint.
- [ ] Brief everyone: this tests BlueMeld, not them; think aloud; it is fine to get stuck.

## During (per participant, per step)

- [ ] Hand over the step's goal from the role file. Do not read out the click path.
- [ ] Start the clock when they start; note the **view** (simple/advanced).
- [ ] Stay quiet. Prompt only with the neutral think-aloud questions in `method.md`.
- [ ] Log errors and dead ends as they happen; write down verbatim quotes.
- [ ] Give the smallest possible hint only at the stop rule; count it and mark the step `help`.
- [ ] Stop the clock at finish or give-up; record `start`, `end`, `success`.
- [ ] Ask the SEQ immediately, verbatim, 1-7; record the number.
- [ ] Hand over the right artifact at the right `T+` point; keep the timeline in `script/timeline.md`
      to hand: when a hunter finds a thing, give them that artifact, not the whole folder.
- [ ] Watch the hand-offs between roles: a team submits -> Intel claims; Intel forwards ->
      Management sees it; Management/Intel approve -> Gold sees the task. Don't let a role sit idle
      waiting for a hand-off that nobody triggered.

## After

- [ ] Give each participant the SUS questionnaire; collect it before they leave.
- [ ] Debrief for five minutes: "What one thing would you change first?"
- [ ] Check `answers.md`: did each board, report, IOC decision, action and decision end where the
      key says? Note every divergence (it is either a participant who went off-script or a product
      problem).
- [ ] Roll the notes into findings (`findings.md`), each with a Nielsen severity.
- [ ] Score and record the SUS results; compute median time on task and median SEQ per step.
- [ ] Write the comparison the session was for (simple vs advanced; strip on vs off; steps vs full
      form), per `method.md`.
- [ ] Separate **product bugs** from **UX findings**: a value the extractor missed, or a refusal
      that shouldn't happen, goes to the product owner with the artifact and the value, not into the
      UX findings.
- [ ] Reset for the next run.
