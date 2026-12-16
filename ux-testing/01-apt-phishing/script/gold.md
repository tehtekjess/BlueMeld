# Gold team - Gabe Mwangi (Gold role) and Nadia Petrov (executor only)

Two accounts here. **Gabe** holds the Gold role: he answers the teams' questions and carries out
approved containment. **Nadia** has only the executor group `netops` and no Gold role - she is in
the story to show the executor-only experience, and in this run she has no task to do.

## Gabe (Gold role) - timeline steps G-01, G-02, G-03

1. **Answer the team's question.** Corporate IT asked, from a board, how to pull a memory image and
   the TLS fingerprint before the infected workstation is reimaged. Reply in the thread with the
   steps, then resolve it. *Done when* your reply is on the team's board and the question is
   resolved.
2. **Carry out the account disable.** Once Management approves it, the task to disable
   `HALCYON\svc-replication` appears in your Tasks. Do it on your side, then record it as executed
   with a note (the AD change / ticket reference). *Done when* the task shows executed and the
   investigation gets a containment event.
3. **Carry out the domain block.** The task to block the C2 domain `cdn.vessel-tracking.example`
   appears. Record it as executed with a note. *Done when* the task shows executed and the
   investigation gets a containment event. (A block cuts no system off, so the map shows none contained.)

You know it went right when the team has your answer, and both containment tasks are executed with a
containment event each.

## Nadia (executor only, netops) - exploratory

Sign in as Nadia and look around. *Expected:* she lands on **Tasks** only - no assistance queue, no
reports, no boards except one behind an approved task routed to `netops`. In this story nothing is
routed to `netops`, so her Tasks list is empty. *Done when* you have confirmed she sees only an
empty Tasks area and cannot reach anything else. Tell the observer whether that felt like a dead end
or an understandable "nothing for you right now".
