# Management — role script

Two managers with different TLP clearance, so they see different things. The portal shows versions and a read-only live view; Management does not edit the boards.

## Morgan Hale — Management, TLP **AMBER**

1. **Read what's waiting.** On the Dashboard, group by threat actor; DRIFT HOLLOW holds the departments' forwarded reports. Open each AMBER version, read the summary for Management, and **Replay in context** to see the worm's path. *Done when:* each pending AMBER version has been read.
2. **Decide.** **Accept** the reports that stand up; **Return with feedback** any that need the beacon evidence or a clearer management summary. You can **bulk-accept** DRIFT HOLLOW's reports from the dashboard. *Done when:* the awaiting list is cleared or the returns are back with the teams.
3. **Approve containment.** On Actions, approve the Engineering host-contain, the C2 firewall block and the Student Services subnet isolation (or deny one with a reason, to exercise a denial). *Done when:* the approved tasks appear in the Gold / netops queues.
4. **Acknowledge the advisory.** Acknowledge the SLATEBLOOM bulletin. *Done when:* the nav badge clears.
5. **What you cannot see.** A report Felix marked **TLP:RED** does not appear for you at all — not in the list, counts or actor page. That is expected; Ola handles it.

## Ola Bright — Management, TLP **RED**

1. **The restricted report.** Open the **TLP:RED** version that Morgan cannot see (for example a report naming a sensitive system). Read it and replay it. *Done when:* the RED version opens for you and replays.
2. **One network, one replay.** Because the organization is a **shared network**, DRIFT HOLLOW's actor replay plays as a single run across the common operating picture (not one tab per team). Open the actor and watch it. *Done when:* the COP replay plays end to end.
3. **Bulk-accept by actor.** From the dashboard, accept DRIFT HOLLOW's remaining pending versions in bulk. *Done when:* the actor's reports are accepted.
4. **COP.** Open the Management COP page; confirm the accepted techniques draw as lines coloured by DRIFT HOLLOW across the shared estate, and the two COP releases are listed. *Done when:* the lines and releases show.
