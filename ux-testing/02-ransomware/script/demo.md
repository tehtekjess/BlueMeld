# Demo cuts — 02 Ransomware

Pre-stage everything up to the first live step: run `setup/org.md`, load both environments, create
the FENWICK HOLLOW actor, and pre-load the morning's Hunt findings (steps A-020..A-100) so the board
already shows the chain. Keep the artifacts open in tabs to paste live.

## 30-minute cut — "speed and coordination"

Show the time-pressure story. Roles on screen: a Hunter (Grace, simpler view), the Fusion analyst,
Incident Command, and IT Operations/NetOps.

1. **(3 min) The simpler view.** Grace opens HUNT-1. Show the **what's-next strip** and **Add
   findings** with the Falcon Mimikatz detection; show the step-by-step TTP report for T1003.001.
2. **(5 min) The chain, fast.** Scroll the pre-staged board: spray → sign-in → RDP → Defender off →
   rclone exfil → shadow deletion → encryption, as events on the timeline. Open the draft replay.
3. **(7 min) Urgent action requests.** A hunter raises the urgent requests (lock out the accounts,
   block the exfil/C2 IPs, isolate `10.72.30.0/24`). Fusion **endorses**; Incident Command
   **approves**; IT Operations marks executed; **AR4 fails** and a fresh request is raised and
   succeeds. **Nina (no Gold role)** works the subnet task from Tasks only.
4. **(4 min) A denial.** Clinical's app-ehr01 containment is endorsed and then **denied** by Incident
   Command with a patient-care reason.
5. **(4 min) Close with requests in flight (KD-56), then reopen.** The Hunt lead closes the board
   while the subnet task is still approved; show the containment event landing on the closed board;
   Incident Command requests an update and the board reopens.
6. **(4 min) Legal hold + leadership pack.** Show the **legal hold** badge and a **refused**
   tombstone; Incident Command exports HUNT-T9 as **PDF** and **DOCX**.
7. **(3 min) Q&A.**

## 60-minute cut — "the whole operation"

Everything in the 30-minute cut, plus the ends people usually miss:

- **(8 min) Two teams.** Show the Clinical team **start CLIN-1 from the Advisory**, Ben (simpler
  view) adding the clinical findings, and CLIN-T1/T2 reported. Show the Fusion **Overlaps** note to
  both boards and the two boards linked **same_campaign**.
- **(10 min) Fusion review in depth.** Claim HUNT-T7 (exfil), run the **version check**: release the
  management text and event descriptions, **vet the encryptor-hash candidate**, forward. Show the
  system card it writes on the team's board.
- **(8 min) Incident Command decisions.** Accept several, **return** HUNT-T6 with a question, apply
  the returned answer, **suggest** tying `203.0.113.60` and have the team apply it.
- **(6 min) Actor and brief.** Publish a **FENWICK HOLLOW brief v1**; Incident Command acknowledges
  it; show the actor replay.
- **(8 min) IOC vetting and the offline coach.** Show the IOCs queue (candidates → confirmed),
  reject the internal noise, and ask the Training-mode coach a question to show the offline
  question-bank reply (model policy is off).
- **(5 min) Wrap-up and findings.** Walk the facilitator's answer key.
