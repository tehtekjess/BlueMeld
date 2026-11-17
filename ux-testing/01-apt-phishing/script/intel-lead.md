# Lena Fischer - Intel cell, lead

You can do everything the analyst can, plus the lead-only powers: create and curate the actor,
re-attribute reports, run the version check, set the final TLP, forward into Management, and publish
the actor brief and the bulletin. Your clearance is RED.

Your goals, in order (timeline steps I-04, I-08, I-09, I-11):

1. **Name the actor.** Once the overlaps are clear, create the threat actor **SALTWIND** (named
   actor; aliases TG-4420 and Sea Lance; the fictional group id and description from
   `setup/intel.md`). Creating it curates it, so teams can be attributed to it. *Done when* SALTWIND
   is in the catalog.
2. **Re-attribute.** Every report came in under the default **Unknown actor**. Move them all to
   SALTWIND, with a reason that cites the shared C2, the reused credential, and the beacon's hash.
   Reports still with the teams or in your review change in place; any report Management already has
   gets a new version. *Done when* the reports read SALTWIND and each origin board shows the move.
3. **Set the markings.** Mark the **LSASS credential-theft report (CORPIT-T7) TLP:AMBER+STRICT** -
   it names how the credentials were taken and should not reach an AMBER-cleared manager. Mark the
   rest **AMBER**. *Done when* the TLP marks are set.
4. **Run the version check and forward.** For each report going to Management, run the version
   check: write the plain-language text for Management, write a change note, release only the
   evidence Management should see, resolve or waive each version-check item, then forward. The
   forward into Management creates the immutable version. *Done when* the reports are with
   Management as versions - and the AMBER+STRICT one is forwarded at that marking.
5. **Publish the brief and the bulletin.** After the first reports are accepted, publish the
   **SALTWIND brief v1** (AMBER) to Management, and publish a **bulletin** (AMBER) to **both** teams
   with the confirmed indicators and the hunt advice (per `setup/intel.md`). Keep "name the source"
   off. *Done when* Management can see the brief and both teams can see the bulletin.

You know it went right when every report is attributed to SALTWIND, the version check passed on
each, the AMBER+STRICT report went up at that marking, and the brief and bulletin are published.
