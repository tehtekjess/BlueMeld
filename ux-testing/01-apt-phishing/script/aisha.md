# Aisha Bello - Port Operations, investigator

You hunt in Port Operations. You never see Corporate IT's boards; you only know what lands in your
own network. Your thread is the lateral movement onto the logistics file server and the staging of
data there, plus the Linux side of the jump host. Advanced tools on.

Your goals, in order (timeline steps POPS-01..POPS-03, POPS-06, POPS-10):

1. **Open the file-server board.** Something authenticated to the logistics file server (FS-PORT-03)
   over WMI from an address that is not one of yours. Open a new investigation (PORTOP #1), add the
   evidence, and make the **lateral-movement** event into the file server. *Done when* the board
   shows the WMI arrival and the source address.
2. **Show the staging.** You will be handed the EDR process tree, an SMB record, a process-creation
   event, and a Sysmon file-create. Add them and show a 7-Zip archive of the manifests share being
   built. *Done when* the archive file and the archiver are on the board.
3. **Set the hypothesis.** Write what you think is happening in one line. *Done when* it shows at the
   top of the board.
4. **The Linux jump host.** Later, help Tomas on the OT board (PORTOP #2): add the jump host's
   `auth.log` and bash history, which show the SSH in and the archive being pulled and pushed out.
   *Done when* the SSH logon event and the exfil command are on #2.
5. **Report your half.** Write up the WMI movement and the archive staging as two technique reports.
   Leave the threat actor as the default. Submit them. *Done when* both are under review.

You know it went right when the file-server board tells the story from WMI arrival to a staged
archive, and your two reports are with the Intel cell.
