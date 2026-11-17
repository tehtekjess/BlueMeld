# Sam - Admin (the facilitator)

You set the organization up before the session and then you step back: you do not play a hunt role.
During the session you hand out artifacts at the right time and watch the role hand-offs. Your full
pre-session work is in `setup/org.md` and the `templates/facilitator-checklist.md`; this file is the
short version of your part.

Before the session (goals, not clicks):

1. **Create the organization** and the admin account from `setup/org.md`.
2. **Set every organization setting** to the values listed: analysts' flags count at once; separate
   enclaves; operational coach, locked; model policy off; default labels; no retention, no legal
   hold. *Done when* the settings save and read back correctly.
3. **Import the teams**, then the **users**. *Done when* two teams exist (CORPIT, PORTOP) and eleven
   users imported with no errors.
4. **Check the two things that are easy to get wrong:**
   - Mina starts in the **simpler view** (advanced tools off); Raj has advanced tools **on**.
   - Marcus is Management **AMBER**; Pilar is Management **RED**.
   - Nadia has **no roles** and executor group `netops` only.
5. **Hand each team its environment:** as Dana, import `env-corp-it.csv` and type the Corporate IT
   subnets/services/trusts/baselines; as Tomas, the same for Port Operations from `env-port-ops.csv`
   and `env-port-ops.md`. *Done when* each team's systems show in the right (blue) band.

During the session:

6. **Hand over artifacts on cue.** Keep `script/timeline.md` open; when a hunter reaches a step,
   give them that step's artifact file - not the whole folder.
7. **Watch the hand-offs.** A team submits -> Intel claims; Intel forwards -> Management sees it;
   Intel endorses and Management approves -> Gold gets the task. Nudge only when a hand-off stalls
   because nobody triggered it, and record the nudge.
8. **Do not coach the UI.** If a participant is stuck, the observer handles it per `method.md`; you
   keep the clock and the evidence flowing.

After:

9. **Check the run against `answers.md`** and note any divergence as either an off-script choice or
   a product problem. An **organization export** (Admin -> Export) at the end gives you a record of
   the run to compare.
