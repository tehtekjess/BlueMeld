# Tomas Reyes - Port Operations, lead

You lead Port Operations and you care most about the OT segment. Your thread is the move from the
file server into the OT jump host, the beacon from it, and the exfiltration out. Advanced tools on.

Your goals, in order (timeline steps POPS-04, POPS-05, POPS-07..POPS-09, POPS-11, and I-07):

1. **Open the OT board.** The file server reached into the OT segment, onto the jump host that
   bridges to the crane controllers. Open a new investigation (PORTOP #2) and add the EDR evidence
   of that move; make the **movement** event into the jump host. *Done when* the board shows the
   file server reaching the jump host.
2. **Show the beacon and the exfil.** You will be handed the firewall records, Zeek connection and
   DNS logs, and a netstat. Add them; make the beacon connection and the large outbound upload into
   timeline events. *Done when* the board has a beacon event and an exfil event with the ~48 MB
   upload to the cargo-themed host.
3. **Tie the host to its MAC.** Add the DHCP lease. The MAC should name the jump host, not become a
   network endpoint in an event. *Done when* the MAC is tied to the system and there is no bogus
   event from it.
4. **Confirm the exfil on the endpoint.** Add the EDR's exfiltration detection. *Done when* the
   exfil event is confirmed.
5. **Join the boards.** The file-server board (#1) and this OT board (#2) are one intrusion. Link
   them as the same campaign and name the campaign on the team's mind map. *Done when* a named
   campaign spans #1 and #2.
6. **Report your half.** Write up the WMI move into the OT jump host and the exfiltration as two
   technique reports. Leave the threat actor as the default. Submit them. *Done when* both are under
   review.
7. **Answer the Intel cell.** The Intel cell returns the OT-movement report asking who the acting
   account was and for the SSH evidence. Add what they asked for and resubmit. *Done when* the
   report is back under review.

You know it went right when the OT board runs from the jump-host move through the exfil, the two
boards are one campaign, and your reports are with Intel (one of them after a round-trip).
