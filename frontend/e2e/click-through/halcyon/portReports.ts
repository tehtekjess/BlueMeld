// Story 1, phase 5, its end: Port Operations joins its two boards and reports what it found
// (ux-testing/01-apt-phishing/script/timeline.md, POPS-09 to POPS-11). Tomas names the team's own campaign; Aisha and
// he write two reports each and leave the threat actor unknown: who it was is the Intel cell's to say.
import { linkTo, mindMap, nameCampaign } from "../boards";
import { openTab, part, type Click } from "../clicks";
import { closeReport, confidence, reportAs, submit, tickEvents, write } from "../reports";
import type { Chapter, Step } from "../story";
import { campaign, linked, portOps, submitted } from "./checks";

const SERVER_BOARD = 1;
const OT_BOARD = 2;

const CAMPAIGN = "SALTWIND - Port Operations";
const THEORY =
  "A stolen replication account came in over WMI from an address outside the port (172.22.10.14), packed the manifests on FS-PORT-03 into an archive (#1), and moved on to JUMP-OT-01, which sent it out (#2). The jump host reaches the crane controllers: we expect the actor to look at them next.";

const join: Step = {
  id: "POPS-09",
  who: "tomas",
  goal: "The file server's board and yours are one intrusion. Link them as the same campaign, name the campaign on the team's mind map, and write down what you think is happening.",
  board: OT_BOARD,
  clicks: [
    ...part(
      "The link",
      linkTo(
        SERVER_BOARD,
        "Same campaign",
        "The same account and the same archive: it was packed on the file server and left through the jump host.",
      ),
    ),
    ...part("The campaign", [mindMap, ...nameCampaign(CAMPAIGN, THEORY)]),
  ],
  does: "As Tomas: links #2 to #1 as the same campaign, then on the mind map names the group SALTWIND - Port Operations and writes the team's theory.",
  look: [
    "On the mind map, #1 and #2 sit in one outline, labelled SALTWIND - Port Operations.",
    "The stolen account joins them: svc-replication, with and without its domain.",
    "Only Port Operations' boards are here. That Corporate IT has a campaign of its own is for the Intel cell to see.",
  ],
  screens: [
    "Dialogs and drawers",
    "Mind map (link chart) — `/app/w/:wsId?view=mindmap`",
    "Mind map side panel: Overview and Details — the right side of `?view=mindmap`",
  ],
  check: async (h) => {
    const [one, two] = await Promise.all([portOps(h, SERVER_BOARD), portOps(h, OT_BOARD)]);
    return [
      linked(two, "#2 and #1 are linked as the same campaign", "same_campaign", SERVER_BOARD),
      ...(await campaign(h, "tomas", [one, two], { name: CAMPAIGN, theory: THEORY })),
    ];
  },
};

interface Written {
  heading: string;
  tick: Click;
  technique: Parameters<typeof reportAs>[0];
  behavior: string;
}

/** Two reports in the full form, each from its events, with high confidence, submitted. */
const reports = (written: readonly Written[]): Click[] => [
  openTab("Events"),
  ...written.flatMap(({ heading, tick, technique, behavior }) =>
    part(heading, [tick, ...reportAs(technique), confidence("High"), write("Behavior", behavior), submit, closeReport]),
  ),
  openTab("TTP reports"),
];

const serverReports: Step = {
  id: "POPS-10",
  who: "aisha",
  goal: "Report what happened on the file server, one technique each: the way in over WMI, and the data packed into an archive. Leave the threat actor as it is, and submit them.",
  board: SERVER_BOARD,
  clicks: reports([
    {
      heading: "The way in",
      tick: tickEvents("Tick the **Lateral movement** event at 11:20:08.", /Lateral movement\s*2026-06-15 11:20:08/),
      technique: { id: "T1047", name: "Windows Management Instrumentation" },
      behavior:
        "At 11:20:08 someone signed in to FS-PORT-03 over WMI as svc-replication, from 172.22.10.14, an address outside the port, and ran commands there.",
    },
    {
      heading: "The staging",
      tick: tickEvents("Tick the two **Execution** events at 11:50.", /Execution\s*2026-06-15 11:50/),
      technique: { id: "T1560.001", name: "Archive via Utility" },
      behavior:
        "At 11:50 svc-replication used 7-Zip on FS-PORT-03 to pack the port's manifests into a password-protected archive, arch_portops.7z, in C:\\PerfLogs.",
    },
  ]),
  does: "As Aisha: two reports in the full form, each from its events, submitted.",
  look: [
    "The keys are Port Operations' own: PORTOP-T1 and PORTOP-T2, both under review.",
    "Open PORTOP-T2: its Archive file is arch_portops.7z, which you tagged on the board. The report needs it.",
  ],
  screens: ["TTP report form (editable drawer body)", "TTP reports tab"],
  check: async (h) => submitted(h, "aisha", await portOps(h, SERVER_BOARD), ["T1047", "T1560.001"]),
};

const otReports: Step = {
  id: "POPS-11",
  who: "tomas",
  goal: "Report the move into the OT segment and the data leaving, one technique each. Leave the threat actor as it is, and submit them.",
  board: OT_BOARD,
  clicks: reports([
    {
      heading: "Into the OT segment",
      tick: tickEvents("Tick the **Lateral movement** event at 12:30:52.", /Lateral movement\s*2026-06-15 12:30:52/),
      technique: { id: "T1047", name: "Windows Management Instrumentation" },
      behavior:
        "At 12:30:52 the file server FS-PORT-03 reached JUMP-OT-01 over WMI and started a relay there that calls cdn.vessel-tracking.example. JUMP-OT-01 is the way into the crane network.",
    },
    {
      heading: "The data leaving",
      tick: tickEvents("Tick the two events at 13:30:18.", /2026-06-15 13:30:18/),
      technique: { id: "T1041", name: "Exfiltration Over C2 Channel" },
      behavior:
        "At 13:30:18 JUMP-OT-01 uploaded the 48 MB archive of the port's manifests to updates.blue-anchor-cargo.example (198.51.100.77) over HTTPS.",
    },
  ]),
  does: "As Tomas: two reports on #2 in the full form, submitted. The second is made from both records of the upload, the firewall's and the EDR's.",
  look: [
    "PORTOP-T3 and PORTOP-T4 are under review. PORTOP-T3 is T1047 again, as PORTOP-T1 is: the same technique, at another place.",
    "On the Events tab, the events they cite say in review, and can't be edited until the reports come back.",
  ],
  screens: ["TTP report form (editable drawer body)", "TTP reports tab"],
  check: async (h) => submitted(h, "tomas", await portOps(h, OT_BOARD), ["T1047", "T1041"]),
};

export const PORT_REPORTS: Chapter = {
  id: "port-reports",
  title: "Port Operations joins its boards and reports",
  minutes: 12,
  steps: [join, serverReports, otReports],
};
