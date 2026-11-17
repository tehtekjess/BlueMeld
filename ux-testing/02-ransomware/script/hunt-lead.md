# Role: Enterprise Hunt lead — Dana Okafor

You run the Hunt team's board under time pressure. Work in the **advanced** view.

## Open and protect the board
- Open a board for the ransomware intrusion (title it however reads clearly, e.g. "GridLok
  ransomware intrusion"). Write the first hypothesis: a ransomware actor got in through the VPN on a
  valid account and spread to the servers.
- **Place the board on legal hold** (More → **Place on legal hold…**). This is a patient-data breach
  headed for insurance and possibly litigation; nothing should be deleted. Confirm the **legal hold**
  badge shows on the header.

## Direct the hunt
- Split the overnight chain across your hunters (see `hunt-hunters.md`): VPN/spray, RDP, credential
  theft/discovery, defences, exfil, destruction. Make sure each pasted finding becomes evidence and
  that timestamped lines become events.
- When the chain is on the board, make sure the team **reports all nine techniques** (HUNT-T1..T9),
  each attributed to **FENWICK HOLLOW**, with its systems and evidence. Leads use the full form;
  let the junior (Grace) use the step-by-step drawer.
- **Ask IT Operations** from the board whether jump01 has persistence and where it beacons; when Ray
  answers in the thread, have a hunter evidence it and flag `203.0.113.60`.

## Containment, closing, reopening
- Back your hunters' urgent action requests (lock out the accounts, block the exfil and C2 IPs,
  isolate the Staff VLAN). You do not approve them — the Fusion cell endorses and Incident Command
  approves — but keep them moving.
- When containment looks complete (~T+0230) and the subnet-isolation task is **approved but not yet
  executed by NetOps**, **close the board**. Confirm the request still carries on and its containment
  event still lands here after closing (KD-56).
- When Incident Command later **requests an update** on HUNT-T9 (the scope grew to the clinical
  VLAN), the board **reopens** on its own; pick the work back up.

## You will know you are done when
- HUNT-1 holds HUNT-T1..T9, all attributed to FENWICK HOLLOW, with a legal-hold badge; the accounts
  are disabled and the exfil/C2 IPs blocked; the Staff VLAN is isolated; the board was closed with a
  request in flight and reopened on an update request.
