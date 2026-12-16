# Gold team — role script

Two executors in different groups. Each sees only the tasks routed to their group, and the board only while a task is open.

## Gabe Innes — Gold (executor group `gold`)

1. **Carry out the host containment.** Your Tasks list holds the approved **network-contain WKS-ENG-07** request. Mark it **executed**. *Done when:* a containment event is recorded on the Engineering board and the host shows "contained" on the map.
2. **Block the C2.** Carry out the approved **block IP / CIDR at the firewall** (the C2 `203.0.113.47`, or the range `203.0.113.0/24`) and the **block DNS** for `cfg.winsvc-telemetry.example`. Mark each executed. *Done when:* the board shows the block carried out; the firewall CEF artifact (`fusion/T+0315`) shows the follow-on blocked attempts.
3. **Shared-network containment.** When a contain task names **FS-CORE-01** (the shared file server), mark it executed and note that, because the network model is **shared network**, every department's copy of FS-CORE-01 is marked contained and their maps refresh. *Done when:* FS-CORE-01 shows "contained" on all three departments' maps.
4. **Answer a question.** If Finance & Admin asked you to pull the memory image (Ask Gold), reply in the thread and resolve it. *Done when:* the reply lands on their board and the ticket is resolved.

## Nadia Prem — executor group `netops` (also Gold)

1. **Isolate the subnet.** Your Tasks list holds the approved **isolate a subnet** request with the CIDR target **`10.88.31.0/24`** (the student labs). Carry it out and mark it **executed**. *Done when:* the request records the containment, its event says how many known systems the range holds, and the map shows those lab systems contained.
2. **Record a failure if you want to exercise it.** Optionally mark one task **failed** with an outcome ("core router change window is closed") to test the failed-task path and Management's view of it.
