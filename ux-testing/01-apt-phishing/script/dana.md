# Dana Okafor - Corporate IT, lead

You lead Corporate IT. You take the credential-theft thread, you link the boards into a campaign,
and you use the lead-only powers (consolidation is a lead's or the Intel cell's alone, and you
raise the account-disable request). Advanced tools on.

Your goals, in order (timeline steps CIT-12, CIT-13..CIT-16, CIT-18, CIT-21, CIT-24):

0. **Fold the duplicate in.** Raj opened #2 for an alert on the same host as #1. From the line on
   #2 that says it overlaps #1, consolidate #2 into #1. *Done when* #2 is merged into #1.
1. **Open the credential-theft board.** The EDR flagged an LSASS access on the finance workstation.
   Open a new investigation (CORPIT #3) and get the detection onto it as a finding, with the
   credential-access event. *Done when* the LSASS dump is evidence and there is an event for it.
2. **Corroborate from memory.** You will be handed a Volatility run. Add it; it should tie the same
   loader to the live C2 socket. *Done when* it is on the board.
3. **Build the Kerberoasting picture.** You will be handed the domain controller's 4769 events, a
   Splunk stats table, and the EDR's view of the roasting tool. Add them, tag the targeted service
   account, and make the roasting clear. *Done when* the `svc-replication` account is tagged and the
   RC4 ticket burst is on the board.
4. **Show the stolen credential in use.** Add the logon evidence that shows the account being used
   from the workstation. *Done when* it is on the board.
5. **Quiet the routine values.** If anyone tagged the proxy (172.22.20.60) or DC01 (172.22.20.10),
   mark them common - as lead you can - so they stop linking boards. *Done when* no routine
   internal address joins boards on the mind map.
6. **Join the boards.** The phishing/C2 board (#1) and this credential-theft board (#3) are one
   intrusion. Link them as the same campaign, then open the team's **mind map**, name the campaign,
   and write a one-line theory of what is happening. *Done when* a named campaign spans #1 and #3.
7. **Report the credential access and the Kerberoasting** as two technique reports. Leave the threat
   actor as the default. Submit them. *Done when* both are under review. (Expect the Intel cell to
   hold the Kerberoasting one while they confirm the DC logs - that is normal.)
8. **Disable the stolen account.** Raise an action request to disable `HALCYON\svc-replication`.
   *Done when* the request is raised and routed.

You know the day went right when #1 and #3 are one campaign, the two reports are with Intel, and the
disable request is moving.
