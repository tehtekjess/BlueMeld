# Mina Sorensen - Corporate IT, investigator (new member, simpler view)

You are new to the team and to BlueMeld. Your account is in the **simpler view** ("Show advanced
tools" is off) - that is deliberate; do not turn it on. Work from goals, not instructions: if you
can't find something, that is useful to the people watching, so think aloud and keep trying before
you ask.

The facilitator hands you each piece of evidence when you reach it. Paste what you are given; let
BlueMeld pull out the values; keep what looks real and drop the noise.

Your goals, in order (timeline steps CIT-01..CIT-08, CIT-17, CIT-19, CIT-22):

1. **Start the investigation.** A finance analyst forwarded a suspicious email. Open a new
   investigation for it. *Done when* you are looking at your new board.
2. **Get the email onto the board.** Put the email in as a finding. Decide which of the values it
   found are worth keeping (the sender, the attachment and its hash, the links) and which are not.
   *Done when* the email is evidence on the board and the real values are tagged.
3. **Say what you think is happening.** Record a first hypothesis in your own words. *Done when* it
   shows at the top of the board.
4. **Follow the file.** You will be handed the endpoint detection, then what the loader pulled down,
   then the live network connections. Get each onto the board, tag the loader and the attacker's
   domain and address, and turn the "it connected out at 08:43" lines into timeline events. *Done
   when* the board has an execution event and at least one beacon connection event, and the C2
   domain and address are marked as indicators.
5. **Catch the fallback.** You will be handed DNS logs. Show the loader's backup channel. *Done
   when* the fallback domain is on the board.
6. **Leave out the noise.** The live connection list also shows your own web proxy and domain
   controller - routine traffic, not the attacker. Keep them off the board. *Done when* only the
   attacker's values are tagged from that paste.
7. **Update your read.** Once the credential-theft board exists (your lead runs it) and you have
   seen the fuller picture, change the hypothesis to match. *Done when* the new hypothesis is
   recorded and the old one is still in the history.
8. **Report the command-and-control.** Write up the HTTPS beacon as a technique report. Use the
   **step-by-step** way of filling the report (you are new; take the guided path). Fill what it
   asks for, waive anything you can't provide with a reason, leave the threat actor as the default
   for now, and submit it to the Intel cell. *Done when* the report says it is under review.
9. **Ask for help.** You want a memory image and the TLS fingerprint pulled before the machine is
   reimaged, and you are not sure how. Ask the Gold team from the board. *Done when* your question
   is sent and you can see it on the board.

Notes for the observer: watch whether the "what's next" strip guides Mina, whether the empty board
tells her what to do, whether she finds **Add findings** without help, whether the glossary terms
help her ("observable", "IOC", "technique"), and whether the step-by-step report is easier for her
than the full form would be.
