// Story 1, phase 5: Port Operations finds the other half (ux-testing/01-apt-phishing/script/timeline.md, POPS-01 to
// POPS-08). Aisha follows a stolen account onto the file server and finds the data it packed there; Tomas, the lead,
// follows it on into the OT segment and finds the data leaving. Neither sees Corporate IT's boards.
import { addFindings, changeKind, newInvestigation, openTab, part, setHypothesis } from "../clicks";
import { found, type Chapter, type Step } from "../story";
import { identify } from "../systems";
import { tagText } from "../tagging";
import { at, events, iocs, keeps, overlaps, portOps, runs, tags, untagged } from "./checks";
import {
  ADD,
  BEACON_SHA,
  BOARD_SCREEN,
  C2,
  C2_IP,
  C2_IPV6,
  EXFIL,
  EXFIL_IP,
  FILE_SERVER,
  JUMP_HOST,
  STOLEN,
  handedToPort,
} from "./values";

const SERVER_BOARD = 1;
const OT_BOARD = 2;
/** WKS-CORP-14's address: the only name the port's own logs have for it. */
const OUTSIDER = "172.22.10.14";
const ARCHIVE = "arch_portops.7z";
const ARCHIVER_SHA = "4aa2e194ee713f32a04104ce5751330928804ac7dbf1fe8ff9e727af926580ba";
const UPLOAD_URL = `https://${EXFIL}/ingest/HLC-4420`;
const USER_AGENT = "VesselSync/4.2";
const MAC = "02:1c:aa:4f:9b:0a";
/** The other lease in the DHCP log: a crane's screen, which has no part in this. */
const HMI = ["172.22.40.20", "02:1c:aa:4f:9b:21", "HMI-BERTH-7"];
const OT_RANGE = "172.22.40.0/24";
const PORT_DC = "172.22.30.10";

const arrival: Step = {
  id: "POPS-01",
  who: "aisha",
  goal: "Something signed in to the port's file server over WMI, from an address that isn't one of yours. Open an investigation for it, with the log and its events.",
  clicks: [
    ...newInvestigation("A WMI sign-in on the file server, from an address that isn't ours"),
    ...addFindings(handedToPort("T+0000-splunk-4648-wmi-fileserver.txt")),
    openTab("Events"),
  ],
  does: "As Aisha: opens Port Operations' #1 and adds Splunk's three records, with the events BlueMeld reads in them.",
  look: [
    "The board is Port Operations' own #1: Corporate IT's boards aren't in this team's list.",
    "Lateral movement at 11:20:08, from 172.22.10.14 to FS-PORT-03, as svc-replication.",
    "What ran there follows, second by second: Execution at 11:20:09 and Discovery at 11:20:11.",
  ],
  screens: ["New investigation dialog — from the investigation space (N or the button)", BOARD_SCREEN, ADD],
  check: async (h) => {
    const b = await portOps(h, SERVER_BOARD);
    const arrived = events(
      b,
      "The sign-in, 172.22.10.14 to FS-PORT-03 at 11:20:08 as svc-replication",
      (e) =>
        at(e, "movement", "11:20:08") && runs(e, OUTSIDER, FILE_SERVER) && e.principal?.value === "svc-replication",
    );
    return [keeps(b, 1), arrived];
  },
};

const staging: Step = {
  id: "POPS-02",
  who: "aisha",
  goal: "Show what was done on the file server. You are handed four more records of it: add them, and get the archive that was made there onto the board.",
  board: SERVER_BOARD,
  clicks: [
    ...part("What the EDR saw", addFindings(handedToPort("T+0005-falcon-tree-wmi-archive.txt"))),
    ...part("The archiver starting", addFindings(handedToPort("T+0010-winsec-4688-archive-staging.txt"))),
    ...part("The admin share", addFindings(handedToPort("T+0015-kibana-smb-adminshare.txt"))),
    ...part("The archive", [
      ...addFindings(handedToPort("T+0020-sysmon-eid11-archive.txt")),
      ...tagText("in the log you just added", /Name="TargetFilename"/, ARCHIVE, "File name"),
    ]),
    openTab("Events"),
  ],
  does: "As Aisha: adds the four records with their events, then selects the archive's name in the last one and tags it as a file name.",
  look: [
    "At 11:50:31 and 11:50:44, 7-Zip packs the manifests on FS-PORT-03 into arch_portops.7z.",
    "At 11:20:05 the admin share was opened from 172.22.10.14, just before the sign-in.",
    "The EDR's record names that address: WKS-CORP-14. It is tagged, though it isn't one of the port's machines.",
    "arch_portops.7z is marked in the log now, and listed under it.",
  ],
  ask: "BlueMeld doesn't pick out a file named inside a path (C:\\PerfLogs\\arch_portops.7z), so Aisha tags it by hand. Should it offer such files too?",
  screens: ["Tag pill and tag menu", "Events tab"],
  check: async (h) => {
    const b = await portOps(h, SERVER_BOARD);
    return [
      keeps(b, 5),
      tags(b, "7-Zip's hash and the archive are tagged", [ARCHIVER_SHA, ARCHIVE]),
      events(b, "7-Zip on FS-PORT-03 at 11:50", (e) => at(e, "execution", "11:50") && runs(e, null, FILE_SERVER), 2),
      events(
        b,
        "The admin share opened from 172.22.10.14 at 11:20:05",
        (e) => at(e, "movement", "11:20:05") && runs(e, OUTSIDER, FILE_SERVER),
      ),
    ];
  },
};

const HYPOTHESIS = "A Corporate credential is being used over WMI to stage data on the port file server.";

const hypothesis: Step = {
  id: "POPS-03",
  who: "aisha",
  goal: "Write down, in one line, what you think is happening.",
  board: SERVER_BOARD,
  clicks: setHypothesis(HYPOTHESIS),
  does: "As Aisha: records the board's first hypothesis.",
  look: ["The hypothesis is in the line under What's next, at the top of the board."],
  screens: ["Plan line, hypothesis bar and merged notice"],
  check: async (h) => {
    const b = await portOps(h, SERVER_BOARD);
    return [
      found(
        "The hypothesis is recorded",
        b.hypotheses.some((x) => x.text === HYPOTHESIS),
      ),
    ];
  },
};

const intoOt: Step = {
  id: "POPS-04",
  who: "tomas",
  goal: "The file server reached into the OT segment, onto the jump host in front of the crane controllers. Open an investigation for it, and put the move on the timeline as what it is: lateral movement.",
  clicks: [
    ...part("A board for it", [
      ...newInvestigation("The file server reached into the OT segment"),
      ...addFindings(handedToPort("T+0025-falcon-wmi-to-jumphost.txt")),
    ]),
    ...part(
      "The kind of event",
      changeKind("Under the event at 12:30:52, click **Edit**.", /12:30:52/, "Lateral movement"),
    ),
  ],
  does: "As Tomas: opens #2 and adds the EDR's record. BlueMeld read its event as a Connection, as the record names a web address, so he changes it to Lateral movement.",
  look: [
    "Lateral movement at 12:30:52, from FS-PORT-03 to JUMP-OT-01, as HALCYON\\svc-replication. The record gives only the file server's address; BlueMeld knows the machine.",
    "A line in the stream says this board overlaps #1, sharing HALCYON\\svc-replication.",
  ],
  screens: ["Events tab", "System cards and overlap (deconfliction) cards"],
  check: async (h) => {
    const b = await portOps(h, OT_BOARD);
    return [
      events(
        b,
        "The move, FS-PORT-03 to JUMP-OT-01 at 12:30:52",
        (e) => at(e, "movement", "12:30:52") && runs(e, FILE_SERVER, JUMP_HOST),
      ),
      tags(b, "The relay's hash is tagged", [BEACON_SHA]),
      overlaps(b, SERVER_BOARD),
    ];
  },
};

const leaving: Step = {
  id: "POPS-05",
  who: "tomas",
  goal: "Show what the jump host talks to. You are handed the firewall's log, two logs of the network sensor, and the jump host's own open connections. Flag what is the attacker's, and leave out what is only the port's own network.",
  board: OT_BOARD,
  clicks: [
    ...part(
      "The firewall",
      addFindings(handedToPort("T+0030-splunk-firewall-jumphost-beacon.txt"), {
        leave: [OT_RANGE],
        ioc: [C2, C2_IP, EXFIL, EXFIL_IP],
      }),
    ),
    ...part("The sensor's connections", addFindings(handedToPort("T+0035-zeek-conn-exfil.txt"), { leave: [PORT_DC] })),
    ...part("The sensor's DNS", addFindings(handedToPort("T+0040-zeek-dns-exfil.txt"), { ioc: [C2_IPV6] })),
    ...part(
      "The jump host's connections",
      addFindings(handedToPort("T+0055-jumphost-netstat.txt"), { leave: [`${C2_IPV6}:443`] }),
    ),
    openTab("Events"),
  ],
  does: "As Tomas: adds the four records, flags the attacker's two domains and three addresses as IOCs, and leaves the port's own range and domain controller untagged.",
  look: [
    "Two connections from JUMP-OT-01: the beacon to 203.0.113.50 at 12:45:03, and the upload to 198.51.100.77 at 13:30:18.",
    "The upload's size is in its line: bytesOut=48122304, 48 MB.",
    "The sensor's logs and the open connections back these up and make no events: they give no time BlueMeld reads.",
    "The attacker's values are marked as IOCs in every log that names them.",
  ],
  screens: ["Events tab", "Observables tab"],
  check: async (h) => {
    const b = await portOps(h, OT_BOARD);
    return [
      iocs(b, "The attacker's domains and addresses are IOCs", [C2, C2_IP, C2_IPV6, EXFIL, EXFIL_IP]),
      untagged(b, "The port's own range and domain controller are left out", [OT_RANGE, PORT_DC]),
      events(
        b,
        "The beacon, JUMP-OT-01 to 203.0.113.50 at 12:45:03",
        (e) => at(e, "connection", "12:45:03") && runs(e, JUMP_HOST, C2_IP),
      ),
      events(
        b,
        "The upload, JUMP-OT-01 to 198.51.100.77 at 13:30:18",
        (e) => at(e, "connection", "13:30:18") && runs(e, JUMP_HOST, EXFIL_IP),
      ),
    ];
  },
};

const shell: Step = {
  id: "POPS-06",
  who: "aisha",
  goal: "Help Tomas with the Linux side of the jump host. You are handed its sign-in log and the account's shell history: show who signed in, and how the archive left.",
  board: OT_BOARD,
  clicks: [
    ...part("The sign-in log", addFindings(handedToPort("T+0045-jumphost-authlog.txt"))),
    ...part("The shell history", addFindings(handedToPort("T+0050-jumphost-bash-history.txt"))),
    openTab("Events"),
  ],
  does: "As Aisha, on Tomas's board: adds the sign-in log with its events, and the shell history.",
  look: [
    "Authentication at 12:31:40, from FS-PORT-03 to JUMP-OT-01, as svc-replication: under a minute after the move Tomas found.",
    "The shell history makes no events, as it has no times. Its two commands are there: the archive fetched from the file server, then sent out.",
    "The board shows both people's work, each card under its author's name.",
  ],
  screens: ["Events tab", BOARD_SCREEN],
  check: async (h) => {
    const b = await portOps(h, OT_BOARD);
    return [
      events(
        b,
        "The sign-in, FS-PORT-03 to JUMP-OT-01 at 12:31:40",
        (e) => at(e, "auth", "12:31:40") && runs(e, FILE_SERVER, JUMP_HOST),
      ),
      tags(b, "The archive, where it was sent and the tool's user agent are tagged", [ARCHIVE, UPLOAD_URL, USER_AGENT]),
    ];
  },
};

const lease: Step = {
  id: "POPS-07",
  who: "tomas",
  goal: "Tie the jump host to its network card. You are handed the DHCP log: add it without the crane's screen or any event, and record the MAC address as JUMP-OT-01's.",
  board: OT_BOARD,
  clicks: [
    ...part("The lease", addFindings(handedToPort("T+0100-dhcp-ot-lease.txt"), { leave: HMI, noEvents: true })),
    ...part("The MAC address, on its machine", identify(JUMP_HOST, MAC)),
  ],
  does: "As Tomas: adds the DHCP log with the jump host's values only and no events, then adds the MAC address to JUMP-OT-01's identifiers.",
  look: [
    "In the Systems tab, click JUMP-OT-01: 02:1c:aa:4f:9b:0a is among its identifiers, as a MAC address.",
    "The timeline is as it was. Handing out an address is no part of the intrusion.",
  ],
  screens: ["Systems tab", "Dialogs and drawers"],
  check: async (h) => {
    const b = await portOps(h, OT_BOARD);
    const { get } = await h.person("tomas");
    const systems = await get<{ label: string; identifiers: { value: string }[] }[]>(
      `/workspaces/${await h.workspace("tomas")}/systems`,
    );
    const jump = systems.find((s) => s.label === JUMP_HOST)?.identifiers.map((i) => i.value.toLowerCase()) ?? [];
    return [
      tags(b, "The MAC address is tagged", [MAC]),
      found("It names JUMP-OT-01", jump.includes(MAC), jump.join(", ")),
      untagged(b, "The crane's screen is left out", HMI),
    ];
  },
};

const upload: Step = {
  id: "POPS-08",
  who: "tomas",
  goal: "Confirm the upload from the machine itself: you are handed the EDR's detection of it.",
  board: OT_BOARD,
  clicks: [...addFindings(handedToPort("T+0060-falcon-detection-exfil.txt")), openTab("Events")],
  does: "As Tomas: adds the detection, with the event BlueMeld reads in it.",
  look: [
    "Exfiltration at 13:30:18, from JUMP-OT-01 to 198.51.100.77, as HALCYON\\svc-replication: the kind is the tactic the detection states.",
    "The firewall's Connection at 13:30:18 is just above it: the same upload, seen from two places.",
  ],
  ask: "The firewall and the EDR each recorded the same upload, so the timeline has it twice. Is that right for you, or would you expect to join them into one event?",
  screens: ["Events tab"],
  check: async (h) => {
    const b = await portOps(h, OT_BOARD);
    return [
      events(
        b,
        "The exfiltration, JUMP-OT-01 to 198.51.100.77 at 13:30:18",
        (e) => at(e, "exfil", "13:30:18") && runs(e, JUMP_HOST, EXFIL_IP) && e.principal?.value === STOLEN,
      ),
    ];
  },
};

export const PORT_OPERATIONS: Chapter = {
  id: "port-operations",
  title: "Port Operations finds the other half",
  minutes: 25,
  steps: [arrival, staging, hypothesis, intoOt, leaving, shell, lease, upload],
};
