# Demo cuts — watering-hole worm

Both cuts assume the setup in `setup/` is already done and the stack is running. Pre-stage the boards listed under "Pre-stage" so the live portion fits the time.

## 30-minute cut

**Show:** the junior hunter's simpler view, the cross-team spread, one containment that propagates, and Management reading the result.

- **Pre-stage:** Finance & Admin's and Student Services' boards fully (reports submitted and accepted); Fusion's COP v1 built and released; the advisory drafted.
- **Live (play these):**
  1. (6 min) **Theo, simpler view.** Paste `eng/T+0005-splunk-proxy-driveby` and `eng/T+0010-falcon`. Let the "what's next" strip walk him Collect → Tag → Timeline. Show the C2 becoming an IOC candidate.
  2. (5 min) **Dana, advanced.** Report ENG-T4 (SMB spread) step by step; raise the **network-contain WKS-ENG-07** urgent request.
  3. (4 min) **Fusion (Felix).** Confirm the C2 IOCs; show **Overlaps** (same C2 across all three departments); release COP v2 (red infrastructure).
  4. (4 min) **Gold (Gabe).** Execute the contain on **FS-CORE-01**; show it mark contained on **all three** departments' maps (shared network).
  5. (6 min) **Management (Morgan).** Accept a report; **Replay in context**; acknowledge the advisory; approve the containment.
  6. (5 min) **Wrap:** show the COP map with DRIFT HOLLOW's lines across the shared estate.

## 60-minute cut

Everything above, plus:

- (8 min) **Student Services (Marco/Lena).** The USB execution; the DHCP MACs and the rogue host; the **short-name vs FQDN merge suggestion** on the portal server (accept it); the **isolate-subnet** request with the CIDR `10.88.31.0/24` to **netops**.
- (6 min) **Finance & Admin (Priya).** The service-install and the subnet sweep; file FINA-T4 with a **subnet pick** in the "Where" step.
- (5 min) **Ola (RED management).** Open the TLP:RED report Morgan can't see; the **one-network actor replay** across the COP; bulk-accept DRIFT HOLLOW.
- (5 min) **Nadia (netops).** Execute the subnet isolation; optionally fail a task to show the failed path.
- (4 min) **Campaign + ATT&CK.** Name the campaign "SLATEBLOOM on campus" on the Engineering mind map (boards #1 and #2); open the ATT&CK view filtered to it to show the stages covered.

## What each cut proves

- The junior hunter can get real findings onto a board and into a report **without the advanced tools**.
- The worm's spread, containment and picture are **shared across departments** (the shared-network model and the COP).
- The Fusion cell's confirm-then-release loop and the advisory reach every department.
