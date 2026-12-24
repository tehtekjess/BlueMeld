// Story 1, phase 4: Corporate IT reports what it found and asks for help (ux-testing/01-apt-phishing/script/timeline.md,
// CIT-19 to CIT-24). Mina writes her first report step by step, Raj and Dana write theirs in the full form, Mina asks
// the Gold team a question, and Raj and Dana ask for the domain to be blocked and the stolen account disabled.
import { openTab, part, type Click } from "../clicks";
import type { Hands } from "../hands";
import {
  addSystem,
  closeReport,
  confidence,
  fileValue,
  number,
  pickCard,
  reportAs,
  submit,
  tickEvents,
  toStep,
  waive,
  write,
} from "../reports";
import { askGold, requestAction } from "../requests";
import { found, type Chapter, type Found, type Step } from "../story";
import { corporate } from "./checks";
import { ADD, BOARD_SCREEN, C2, HOST } from "./values";

const THEFT = 3;

interface Report {
  key: string;
  attack_id: string | null;
  status: string;
  threat_actor: { is_default: boolean } | null;
}

/** The board's reports, as its team lists them. */
async function reportsOn(h: Hands, number: number): Promise<Report[]> {
  const board = await corporate(h, number);
  return (await h.person("mina")).get<Report[]>(`/investigations/${board.id}/ttp-reports`);
}

/** Each technique has a report on the board, submitted to the Intel cell and left with the Unknown actor. */
function submitted(reports: readonly Report[], techniques: readonly string[]): Found[] {
  return techniques.map((t) => {
    const r = reports.find((x) => x.attack_id === t);
    return found(
      `${t} is submitted, with the Unknown actor`,
      r?.status === "submitted" && !!r.threat_actor?.is_default,
      r ? `${r.key} ${r.status}` : "no report",
    );
  });
}

const C2_BEHAVIOR =
  "From 08:43:12 to 08:45:14 UTC, svchost-helper.exe on WKS-CORP-14 talked to cdn.vessel-tracking.example (203.0.113.50) over HTTPS once a minute. The proxy logged three of the requests, the EDR saw the connection held open, and Kibana kept its TLS fingerprint.";
const C2_FOR_MANAGEMENT =
  "A finance workstation is in regular contact with an attacker's server over ordinary web traffic, once a minute. The attacker can send it commands for as long as it stays connected.";

const c2Report: Step = {
  id: "CIT-19",
  who: "mina",
  goal: "Report the command-and-control channel as a technique: step by step, as you are new. Fill what it asks for, waive what doesn't apply with a reason, leave the threat actor as it is, and submit it to the Intel cell.",
  board: 1,
  clicks: [
    openTab("Events"),
    tickEvents(
      "Tick the five **Connection** events from 08:43:12 to 08:45:14 (the boxes at their left).",
      /Connection\s*2026-06-15 08:4[345]/,
    ),
    ...reportAs({ id: "T1071.001", name: "Web Protocols", suggested: true }),
    ...part("The report, step by step", [
      confidence("High"),
      toStep("2. What happened"),
      write("Behavior", C2_BEHAVIOR),
      toStep("5. Details"),
      number("Beacon interval (seconds)", 60),
      toStep("7. Check and submit"),
      write("Draft for Management", C2_FOR_MANAGEMENT),
      ...waive("Other affected systems", "Only the workstation and the attacker's server take part in the beacon."),
      submit,
      closeReport,
    ]),
  ],
  does: "As Mina: ticks the beacon events, reports them as T1071.001 Web Protocols, and goes through the report's steps: her confidence, the behavior in her own words, the beacon's interval, the text for Management, a waiver, and the submit.",
  look: [
    "The report opened at the first step with something to fill: Who and how sure.",
    "The systems, the time range, the domain, address, JA3 and user agent, and the five events came from the ticked events.",
    "Behavior started empty, and the report asked for it: the events hold only log lines, which stay on them.",
    "The waiver's reason shows under the gap, for the Intel cell.",
  ],
  ask: "Did the steps make the report easier to write than the full form would have?",
  screens: ["TTP selection bar", "TTP report drawer — `?ttp=<id>`", "TTP report, step by step (editable drawer body)"],
  check: async (h) => submitted(await reportsOn(h, 1), ["T1071.001"]),
};

const COMMAND_LINE =
  "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -nop -w hidden -enc <base64 removed>";

const OPENED_BEHAVIOR =
  "At 08:41:19 j.harbor opened Manifest.lnk, on the disk image from the email, on WKS-CORP-14. It started cmd.exe, then PowerShell, then svchost-helper.exe.";
const POWERSHELL_BEHAVIOR =
  "On WKS-CORP-14, Manifest.lnk ran PowerShell in a hidden window with an encoded command, which started svchost-helper.exe from the user's Temp folder.";
const DNS_BEHAVIOR =
  "At 09:05 and 09:06 the loader on WKS-CORP-14 looked up sync.port-authority-updates.example through 198.51.100.23, not the company's own resolver: a second channel, over DNS.";

/** One of Raj's reports, from what is ticked to the submit, in the full form. */
function rajReports(): Click[] {
  return [
    ...part("Spearphishing attachment", [
      openTab("Events"),
      tickEvents("Tick the **Delivery** event at 08:12:04.", /Delivery\s*2026-06-15 08:12/),
      ...reportAs({ id: "T1566.001", name: "Spearphishing Attachment" }),
      confidence("High"),
      submit,
      closeReport,
    ]),
    ...part("User execution", [
      tickEvents("Tick the **Execution** event at 08:41:19.", /Execution\s*2026-06-15 08:41:19/),
      ...reportAs({ id: "T1204.002", name: "Malicious File" }),
      confidence("High"),
      write("Behavior", OPENED_BEHAVIOR),
      submit,
      closeReport,
    ]),
    ...part("PowerShell", [
      tickEvents("Tick the **Execution** event at 08:41:19 again.", /Execution\s*2026-06-15 08:41:19/),
      ...reportAs({ id: "T1059.001", name: "PowerShell" }),
      confidence("Medium"),
      fileValue("PowerShell command line", COMMAND_LINE),
      write("Behavior", POWERSHELL_BEHAVIOR),
      submit,
      closeReport,
    ]),
    ...part("The DNS fallback", [
      tickEvents("Tick the two **Connection** events at 09:05 and 09:06.", /Connection\s*2026-06-15 09:0[56]/),
      ...reportAs({ id: "T1071.004", name: "DNS" }),
      confidence("High"),
      write("Behavior", DNS_BEHAVIOR),
      submit,
      closeReport,
    ]),
    ...part("The Run key", [
      ...pickCard(
        "In the stream, find the registry export (it starts **Windows Registry Editor Version 5.00**) and open its **⋯** menu.",
        /Windows Registry Editor Version 5\.00/,
      ),
      ...reportAs({ id: "T1547.001", name: "Registry Run Keys / Startup Folder", tactic: "Persistence" }),
      confidence("High"),
      write("Behavior", RUN_KEY_BEHAVIOR),
      addSystem("Host", HOST),
      ...waive(
        "Set when the behavior was first seen",
        "A registry export has no times. The loader first ran at 08:41:19.",
      ),
      submit,
      closeReport,
    ]),
  ];
}

const RUN_KEY_BEHAVIOR =
  "The loader added a Run key, VesselSync, under HKCU on WKS-CORP-14, so svchost-helper.exe starts again, with the C2 address, each time j.harbor logs on.";

const RAJ_TECHNIQUES = ["T1566.001", "T1204.002", "T1059.001", "T1071.004", "T1547.001"];

const chainReports: Step = {
  id: "CIT-20",
  who: "raj",
  goal: "Report the rest of the chain, one technique each: the phishing attachment, the user opening it, the PowerShell, the DNS fallback and the Run key. Use the full form, leave the threat actor as it is, and submit them.",
  board: 1,
  clicks: rajReports(),
  does: "As Raj: five reports in the full form, each made from the events or the card behind it, with his confidence, and the PowerShell command line the sensor kept. All five are submitted.",
  look: [
    "Raj's reports open in the full form; Mina's opened in steps.",
    "The phishing report's Behavior starts with the email's delivery in words; the others start empty.",
    "The Run key's report came from a card, not an event: a registry export has no time.",
    "The TTP reports tab lists six, all under review.",
  ],
  screens: ["TTP report form (editable drawer body)", "TTP reports tab"],
  check: async (h) => submitted(await reportsOn(h, 1), RAJ_TECHNIQUES),
};

const LSASS_BEHAVIOR =
  "At 10:15:07 the loader on WKS-CORP-14 had one of Windows' own programs read LSASS's memory and write it to a file in the user's Temp folder.";
const TICKET_BEHAVIOR =
  "At 10:40 the loader on WKS-CORP-14 asked DC01 for a service ticket for svc-replication in RC4 (0x17), an old encryption that lets the account's password be guessed offline.";

const theftReports: Step = {
  id: "CIT-21",
  who: "dana",
  goal: "Report the credential theft and the Kerberoasting, one technique each. Leave the threat actor as it is, and submit them.",
  board: THEFT,
  clicks: [
    ...part("The LSASS read", [
      openTab("Events"),
      tickEvents("Tick the **Credential access** event at 10:15:07.", /Credential access\s*2026-06-15 10:15:07/),
      ...reportAs({ id: "T1003.001", name: "LSASS Memory" }),
      confidence("High"),
      write("Behavior", LSASS_BEHAVIOR),
      submit,
      closeReport,
    ]),
    ...part("The Kerberoasting", [
      tickEvents("Tick the **Authentication** event at 10:40:03.", /Authentication\s*2026-06-15 10:40:03/),
      ...reportAs({ id: "T1558.003", name: "Kerberoasting" }),
      confidence("Medium"),
      write("Behavior", TICKET_BEHAVIOR),
      submit,
      closeReport,
    ]),
  ],
  does: "As Dana: two reports on #3 in the full form, each from its event, submitted.",
  look: ["The report keys go on counting from Mina's and Raj's: CORPIT-T7 and CORPIT-T8.", "Both are under review."],
  screens: ["TTP report form (editable drawer body)", BOARD_SCREEN],
  check: async (h) => submitted(await reportsOn(h, THEFT), ["T1003.001", "T1558.003"]),
};

const QUESTION =
  "Before WKS-CORP-14 is reimaged: how do I pull a memory image of it from Falcon, and the JA3 fingerprint of its HTTPS beacon to cdn.vessel-tracking.example?";

interface Asked {
  platform: string;
  question: string;
  status: string;
}

const help: Step = {
  id: "CIT-22",
  who: "mina",
  goal: "You want a memory image and the beacon's TLS fingerprint pulled before the machine is reimaged, and you aren't sure how. Ask the Gold team from the board.",
  board: 1,
  clicks: askGold("CrowdStrike", QUESTION),
  does: "As Mina: asks the Gold team, about CrowdStrike, how to pull the memory image and the JA3.",
  look: ["The question is a card in the stream, waiting for the Gold team's answer."],
  screens: [ADD, "Dialogs and drawers"],
  check: async (h) => {
    const board = await corporate(h, 1);
    const asked = await (await h.person("mina")).get<Asked[]>(`/investigations/${board.id}/assistance-requests`);
    const mine = asked.find((a) => a.question === QUESTION);
    return [
      found(
        "The question is with the Gold team, about CrowdStrike",
        mine?.platform === "CrowdStrike",
        mine ? `${mine.platform}, ${mine.status}` : "not asked",
      ),
    ];
  },
};

interface Raised {
  action_type: { key: string } | null;
  target: string;
  status: string;
}

/** The action of this kind raised on the board, against this target. */
async function raised(h: Hands, number: number, key: string, on: string): Promise<Found> {
  const board = await corporate(h, number);
  const all = await (await h.person("mina")).get<Raised[]>(`/investigations/${board.id}/action-requests`);
  const r = all.find((a) => a.action_type?.key === key && a.target === on);
  return found(
    `A ${key} request against ${on} is raised`,
    !!r,
    all.map((a) => `${a.action_type?.key ?? "?"} ${a.target}`).join(", ") || "none",
  );
}

const block: Step = {
  id: "CIT-23",
  who: "raj",
  goal: "Ask for the attacker's command-and-control domain to be blocked.",
  board: 1,
  clicks: requestAction({
    action: "Block or sinkhole a DNS name (Active Directory DNS)",
    target: { observable: C2 },
    scope: "Internal DNS, every resolver; until the investigation closes",
    justification:
      "WKS-CORP-14 beacons to this domain once a minute (E6), and a Splunk notable caught it (E13). Sinkholing it cuts the attacker's main channel.",
    evidence: ["E6", "E13"],
  }),
  does: "As Raj: raises a request to sinkhole cdn.vessel-tracking.example, with the proxy log and the notable as evidence.",
  look: [
    "The request is on its way to the Intel cell, then Management, then the Gold team.",
    "The board stays open while it moves.",
  ],
  screens: [ADD, "Dialogs and drawers"],
  check: async (h) => [await raised(h, 1, "block_dns", C2)],
};

const ACCOUNT = "HALCYON\\svc-replication";

const disable: Step = {
  id: "CIT-24",
  who: "dana",
  goal: "Ask for the stolen account, HALCYON\\svc-replication, to be disabled.",
  board: THEFT,
  clicks: requestAction({
    action: "Lock out or disable a user account (Active Directory)",
    target: { observable: ACCOUNT },
    scope: "Disable the account and reset its password; revoke its sessions",
    justification:
      "Its service tickets were Kerberoasted from WKS-CORP-14 (E3), and the account was then used from there on DC01 (E6).",
    evidence: ["E3", "E6"],
  }),
  does: "As Dana: raises a request to disable svc-replication, with the domain controller's events and the logon as evidence.",
  look: [
    "A lockout contains no system: on the map, nothing shows as contained when it is carried out (that comes in a later chapter).",
  ],
  screens: [ADD, "Dialogs and drawers"],
  check: async (h) => [await raised(h, THEFT, "lockout_user", ACCOUNT)],
};

export const REPORTS_AND_REQUESTS: Chapter = {
  id: "reports-and-requests",
  title: "Corporate IT reports, and asks for help",
  minutes: 25,
  steps: [c2Report, chainReports, theftReports, help, block, disable],
};
