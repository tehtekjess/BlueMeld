# Role: Enterprise Hunt hunters — Marcus, Priya, Tomas, Grace

Four of you work the board at once. **Grace is a new member in the simpler view** — her steps are
marked; the study watches whether she can find her way with the what's-next strip, Add findings, the
empty states, and the step-by-step TTP report. Marcus, Priya and Tomas are in the advanced view.

Everything is pasted with **Add findings** (say where you found it, paste, review the values and
events, save). Flag external IPs, domains, hashes and the note as IOCs — in this organization a flag
makes a **candidate** that the Fusion cell confirms.

## Marcus — the note and the aftermath
- Get the **ransom note** (`T+0005`) and the **encrypted share listing** (`T+0010`) onto the board
  as evidence. Flag the contact email, the onion URL, and `RESTORE-GRIDLOK.txt`.
- Later, raise the first urgent action requests: **lock out** `RBH\svc-reporting` and `RBH\dadmin`,
  and **block** `198.51.100.50` (exfil) and `203.0.113.45` (C2). When the C2 block **fails**, raise
  it again (a failed request can't be resubmitted — raise a fresh one).

## Priya — the way in and the exfil
- Work the VPN: the **geoip/spray stats/spray success** (`T+0015/0020/0025`), the **CEF gateway**
  and **syslog** (`T+0030/0040`), and the **Apache portal** log (`T+0122`). Make the spraying and
  the 02:14 sign-in into events. Flag `192.0.2.77`; note the unpatched CVE and that MFA was off.
- Work the exfil: the **rclone config** (`T+0110`), **Zeek** (`T+0115`), **firewall CEF**
  (`T+0120`) and the **Splunk JSON** (`T+0105`). Flag `198.51.100.50` and `vaultstream-sync.example`;
  note the blanket `10.72.20.0/24` egress rule.
- Raise the urgent request to **isolate the Staff VLAN** `10.72.30.0/24` (it routes to NetOps). The
  target is a range — it names a subnet, not a single system; the picker will say so.

## Tomas — movement, defences, destruction
- Work the **4624/4625 XML** (`T+0035`), the **Kibana RDP ECS** (`T+0045`) and the **DHCP pool**
  (`T+0112`): make the RDP sign-in events (each hop comes with its source, target and account).
- Work the **GPO/Defender** (`T+0100`) and the **PsExec 7045** (`T+0102`): record how Defender was
  turned off and how the encryptor was pushed.
- Work the **vssadmin** (`T+0125`) and the **Falcon encryptor** (`T+0130`): make the shadow-deletion
  and encryption events; flag the encryptor hash. When asked, try to **tombstone** a redundant
  screenshot — it should be **refused** under the legal hold.

## Grace (new, simpler view) — credential theft and discovery
- Start from the **what's-next strip**: it should point you to **Add findings** first.
- Add the **Falcon Mimikatz detection** (`T+0050`) and the **discovery** Event Search (`T+0055`),
  then the **Amcache** (`T+0058`) and **prefetch** (`T+0103`). Flag the Mimikatz hash.
- Report one technique with the **step-by-step** drawer (Steps view): **T1003.001 LSASS Memory** on
  jump01. Work through Technique → What happened → Where → Proof → Who → Check and submit. Tell the
  facilitator where you got stuck or had to ask.

## You will know you are done when
- The overnight chain — spray, sign-in, discovery, credential theft, RDP, Defender off, exfil,
  shadow deletion, encryption — is all on HUNT-1 as events and evidence, the external IOCs are
  flagged as candidates, and the nine techniques are reported.
