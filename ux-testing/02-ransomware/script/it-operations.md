# Role: IT Operations (Gold) — Ray Castillo, and NetOps — Nina Park

Two people here. **Ray** holds the Gold role and the groups `gold` and `netops`: he answers the
assistance thread and works the firewall/AD tasks and the subnet task. **Nina** holds only the
`netops` executor group, no Gold role: she sees **only Tasks** and works the subnet isolation.

## Ray — assistance
- The Hunt team asks from their board whether jump01 has persistence. In the **Assistance** thread,
  **reply** with the autoruns output (`artifacts/gold/T+0135-gold-rtr-autoruns.txt`): two scheduled
  tasks — an rclone sync and a beacon to `203.0.113.60:8443`. **Resolve** the ticket when done.

## Ray — tasks (firewall and AD)
- On **Tasks**, work the approved requests routed to `gold`:
  - **AR1 / AR2** lock out `RBH\svc-reporting` and `RBH\dadmin` → mark **executed** (note the AD
    action you took).
  - **AR3** block `198.51.100.50` → mark **executed**.
  - **AR4** block `203.0.113.45` → **mark FAILED**: "pfSense HA pair out of sync; rule not committed."
  - **AR4b** (the Hunt team's fresh request for the same IP) → mark **executed** once it is approved.
- Each execution posts a **containment** event on the Hunt board automatically; a failure posts a
  FAILED card and no event.

## Nina — the subnet task (no Gold role)
- You see only **Tasks**. When **AR5** (isolate subnet `10.72.30.0/24`) is approved, work it and
  mark it **executed** (note: "ACL applied on the core routers; Staff VLAN isolated"). The target is
  a **range**, not a single host; the task shows the CIDR, not a system.
- Note for the study: you never see the Assistance queue, and you can open the task's board
  read-only only while the task is approved.

## KD-56 note
- If the Hunt lead closes the board while AR5 is still approved, you can still execute it; the
  containment event lands on the **closed** board.

## Done when
- The accounts are disabled, the exfil and C2 IPs are blocked (after one failed attempt and a
  retry), the Staff VLAN is isolated by NetOps, and the jump01 persistence answer is in the thread.
