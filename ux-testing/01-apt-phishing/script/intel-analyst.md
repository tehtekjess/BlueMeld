# Ivan Kowalski - Intel cell, analyst

You see every team's boards and reports, but you don't edit a team's board - you comment, vet, and
decide IOCs. You cannot forward to Management or run the version check; that is the lead's. You are
the one who spots that the two teams are looking at one actor.

Your goals, in order (timeline steps I-01, I-02, I-03, I-05, I-06, I-10):

1. **Clear the queue.** Claim the reports the teams submitted so the teams see them in review and
   you own them. *Done when* the queue is claimed.
2. **See across the teams.** Open the cross-team overlaps view. Several values sit on both teams'
   boards: the C2 domain and address, the beacon's hash, and Corporate IT's workstation (its name and
   address are the source of Port Operations' WMI calls); the reused service account too, once a
   team has flagged it as an indicator. Pass a
   short note onto the relevant boards so each team knows the value is seen elsewhere - **without
   naming the other team**. *Done when* each team has the note and neither learns who the other is.
3. **Vet the indicators.** The teams flagged indicators (their flags count at once here). Confirm
   the real SALTWIND infrastructure and tooling; reject any noise a team flagged (internal
   infrastructure such as the proxy or the domain controller). Use the list in `setup/intel.md`.
   *Done when* the IOC list is clean: confirmed where it should be, rejected where it is noise.
4. **Send one back.** The Port Operations OT-movement report does not name the acting account or
   cite the SSH evidence. Comment to the team (a canned question helps), then return it with that
   question. *Done when* the report is back with the team.
5. **Hold one.** The Corporate Kerberoasting report is sound but you want the DC logs confirmed
   before it goes further. Put it on hold with an internal note. *Done when* it is flagged held and
   the team sees it is on hold.
6. **Endorse the fast-lane requests.** Two action requests come up: block the C2 domain, and disable
   the stolen account. Endorse both so Management can approve them. *Done when* both are endorsed.

You know it went right when every submitted report is claimed, the overlaps note has reached both
teams blind to each other, the IOC list is vetted, one report is returned and one is held, and the
two action requests are with Management.
