// Story 1, phase 1: Corporate IT opens the hunt (ux-testing/01-apt-phishing/script/timeline.md, CIT-01 to CIT-10).
// Mina, new and in the simpler view, builds the first board from a phishing email to the attacker's two channels; Raj
// adds the host analysis.
import { addEvent, addFindings, newInvestigation, openTab, part, setHypothesis } from "../clicks";
import { readEvidence, type Evidence } from "../evidence";
import { found, type Chapter, type Found, type Step } from "../story";
import { at, BOARD, boardOne, events, iocs, keeps, tags, TEAM, untagged } from "./checks";
import { FOLDER } from "./setUp";

const TITLE = "Phishing email with an ISO attachment, sent to finance";
const HOST = "WKS-CORP-14";
const LURE = "maritime-logistics-portal.example";
const RELAY = "192.0.2.77";
const C2 = "cdn.vessel-tracking.example";
const C2_IP = "203.0.113.50";
const C2_IPV6 = "2001:db8:4f::50";
const FALLBACK = "sync.port-authority-updates.example";
const FALLBACK_IP = "198.51.100.23";
const JA3 = "9e420aa60d9101fa1a916d30fe92781d";
const LOADER = "svchost-helper.exe";
const LOADER_SHA = "a77ed3139149a9357b57fe20f9533789f82571d7b18eb87df52c231703025207";
const LOADER_MD5 = "db0b32df282cc1b5c50032223c0dacae";
const ISO_SHA = "e3c8a000672b4977de8af1988fd83cb2b78d41bf40231dad737e52b042b67745";
const BEACON_SHA = "c6c32132885c6e6141cd95e78e349915666554aa7c77b893d2b16faec3ef3900";
const RUN_KEY = "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const NULL_SHA1 = "0000000000000000000000000000000000000000";
const PROXY = "172.22.20.60";
const DC = "172.22.20.10";

const BOARD_SCREEN = "Investigation page (the board) — `/app/w/:wsId/i/:invId`";
const ADD = "Quick-action bar";

/** What a hunter was handed: one of the team's artifact files. */
const handed = (file: string): Evidence => readEvidence(FOLDER, `corp-it/${file}`);

const opening: Step = {
  id: "CIT-01",
  who: TEAM,
  goal: "A finance analyst forwarded a suspicious email. Open an investigation for it, and get the email onto the board.",
  clicks: [
    ...newInvestigation(TITLE),
    ...addFindings(handed("T+0000-email-phishing-lure.txt"), {
      noSearch: true,
      leave: ["<2f1c0b9a-77d2-4e61-9a1a-5c3e2b11a004@maritime-logistics-portal.example>"],
      ioc: [RELAY, ISO_SHA],
    }),
    openTab("Events"),
  ],
  does: "Opens a new investigation, then pastes the email into Add findings, leaves the message ID untagged and saves.",
  look: [
    "The email is kept as evidence, with a caption made from its subject.",
    "The sender, the relay's address, the attachment, its hash and both links are tagged. The links were written hxxps[://] and read correctly.",
    "The timeline has one event: the email's delivery, from 192.0.2.77, when the mail server received it.",
    "What's next has moved on from Collect.",
  ],
  screens: [
    "New investigation dialog — from the investigation space (N or the button)",
    BOARD_SCREEN,
    "What's next strip",
    ADD,
  ],
  check: async (h) => {
    const b = await boardOne(h);
    return [
      found("An open investigation", b.status === "open", b.status),
      found(
        "The email is evidence",
        b.evidence.some((e) => e.evidence_type === "email"),
      ),
      tags(b, "The sender, relay, attachment hash and lure link are tagged", [
        `logistics-desk@${LURE}`,
        RELAY,
        ISO_SHA,
        `https://${LURE}/dl/Invoice_Q2_Manifest.iso`,
      ]),
      events(b, "A delivery from 192.0.2.77 at 08:12", (e) => at(e, "delivery", "08:12") && e.source?.label === RELAY),
      found("The email made no other event", b.events.length === 1, `${b.events.length} events`),
    ];
  },
};

const FIRST_HYPOTHESIS = "Finance workstation possibly hit by a phishing attachment.";

const hypothesis: Step = {
  id: "CIT-02",
  who: TEAM,
  goal: "Say what you think is happening: record a first hypothesis in your own words.",
  board: BOARD,
  clicks: [...setHypothesis(FIRST_HYPOTHESIS), openTab("Summary")],
  does: "Opens Hypothesis from the quick actions and records one.",
  look: [
    "The hypothesis shows at the top of the board.",
    "It is in the stream as a card of its own, so its history stays.",
  ],
  screens: ["Plan line, hypothesis bar and merged notice", "Summary tab"],
  check: async (h) => {
    const b = await boardOne(h);
    return [found("A hypothesis is recorded", b.hypotheses.length > 0)];
  },
};

const gateway: Step = {
  id: "CIT-03",
  who: TEAM,
  goal: "You are handed the mail gateway's log. Add it to the board.",
  board: BOARD,
  clicks: [...addFindings(handed("T+0005-splunk-mailgw-delivery.txt"), { noEvents: true }), openTab("Observables")],
  does: "Adds the Splunk lines, with the search that found them. Every value is on the board already; the two log lines are left off the timeline, which has the delivery.",
  look: [
    "The search is kept as a card, and the log lines reply to it.",
    "In the review, the values already tagged say on the board.",
    "Nothing is tagged twice.",
  ],
  screens: ["Stream cards (anatomy and per-card actions)", "Observables tab"],
  check: async (h) => {
    const b = await boardOne(h);
    const sender = `logistics-desk@${LURE}`;
    const times = b.observables.filter((o) => o.value === sender).length;
    return [keeps(b, 2), found("The sender is on the board once", times === 1, `${times} times`)];
  },
};

const detection: Step = {
  id: "CIT-04",
  who: TEAM,
  goal: "Follow the file. You are handed the Falcon detection: get it onto the board, tag the loader, and put the execution on the timeline.",
  board: BOARD,
  clicks: [
    ...part(
      "The detection",
      addFindings(handed("T+0010-falcon-detection-iso-lnk-loader.txt"), {
        leave: ["explorer.exe", "cmd.exe"],
        ioc: [LOADER_SHA, LOADER_MD5],
        noEvents: true,
      }),
    ),
    ...part(
      "The execution, on the timeline",
      addEvent({
        at: "2026-06-15T08:41:19Z",
        kind: "Execution",
        target: HOST,
        text: "The ISO was mounted, Manifest.lnk ran PowerShell, and PowerShell started svchost-helper.exe.",
      }),
    ),
  ],
  does: "Adds the detection, flags the loader's hashes as IOCs, then makes the execution event by hand, with the detection behind it.",
  look: [
    "The timeline has Execution at 08:41:19 on WKS-CORP-14.",
    "WKS-CORP-14 is blue: BlueMeld knew the machine from the asset list, by its short name and its full one.",
    "The loader's SHA-256 and MD5 are IOCs at once. In this organization an analyst's flag counts.",
  ],
  screens: ["Events tab", "Tag pill and tag menu"],
  check: async (h) => {
    const b = await boardOne(h);
    const onHost = (kind: string, time: string) => (e: Parameters<typeof at>[0]) =>
      at(e, kind, time) && e.target?.label === HOST;
    return [
      tags(b, "The loader is tagged", [LOADER]),
      iocs(b, "Its SHA-256 and MD5 are IOCs", [LOADER_SHA, LOADER_MD5]),
      events(b, "An execution on WKS-CORP-14 at 08:41", onHost("execution", "08:41")),
    ];
  },
};

const ingress: Step = {
  id: "CIT-05",
  who: TEAM,
  goal: "You are handed what the loader pulled down. Tie the second file and the attacker's domain and address in.",
  board: BOARD,
  clicks: [
    ...addFindings(handed("T+0012-falcon-ingress-beacon-dll.txt"), { ioc: [C2, C2_IP, BEACON_SHA] }),
    openTab("Observables"),
  ],
  does: "Adds the Falcon event and flags beacon.dll's hash, the domain and the address as IOCs.",
  look: [
    "The domain, the address and beacon.dll's hash are marked as IOCs.",
    "203.0.113.50 is on the network map in grey space: outside, and nobody has called it the attacker's yet.",
  ],
  screens: ["Observables tab", "Systems tab"],
  check: async (h) => {
    const b = await boardOne(h);
    return [iocs(b, "The attacker's domain, address and second file are IOCs", [C2, C2_IP, BEACON_SHA])];
  },
};

const netstat: Step = {
  id: "CIT-06",
  who: TEAM,
  goal: "The live connection list shows the beacon, and your own proxy and domain controller too. Keep the attacker's addresses, leave out the routine ones, and put the beacon on the timeline.",
  board: BOARD,
  clicks: [
    ...part(
      "The connection list",
      addFindings(handed("T+0015-falcon-rtr-netstat-beacon.txt"), {
        leave: [PROXY, DC],
        ioc: [C2_IPV6],
        noEvents: true,
      }),
    ),
    ...part(
      "The beacon, on the timeline",
      addEvent({
        at: "2026-06-15T08:43:12Z",
        kind: "Connection",
        source: HOST,
        target: C2_IP,
        text: "svchost-helper.exe holds an HTTPS connection open to 203.0.113.50, and one to the same server over IPv6.",
      }),
    ),
  ],
  does: "Adds the list without the proxy's and the domain controller's addresses, flags the IPv6 address, and makes the beacon event by hand.",
  look: [
    "The proxy (172.22.20.60) and the domain controller (172.22.20.10) are not tagged.",
    "The attacker's IPv6 address is tagged whole, without the brackets and the port.",
    "The timeline has the connection from WKS-CORP-14 to 203.0.113.50.",
  ],
  screens: ["Events tab", "Evidence tab"],
  check: async (h) => {
    const b = await boardOne(h);
    const beacon = (e: Parameters<typeof at>[0]): boolean =>
      at(e, "connection", "08:43:12") && e.source?.label === HOST && e.target?.label === C2_IP;
    return [
      untagged(b, "The proxy and the domain controller are left out", [PROXY, DC]),
      iocs(b, "The attacker's IPv6 address is an IOC", [C2_IPV6]),
      events(b, "The beacon, WKS-CORP-14 to 203.0.113.50 at 08:43", beacon),
    ];
  },
};

const proxyLog: Step = {
  id: "CIT-07",
  who: TEAM,
  goal: "You are handed the proxy's log of the same traffic. Show that it repeats every minute.",
  board: BOARD,
  clicks: [...addFindings(handed("T+0020-splunk-proxy-beacon-cef.txt"), { ioc: [JA3] }), openTab("Events")],
  does: "Adds the three CEF lines with the three connections BlueMeld reads in them, and flags the TLS fingerprint.",
  look: [
    "Three connections a minute apart: 08:43, 08:44 and 08:45.",
    "The address 172.22.10.14 in the log became WKS-CORP-14 on the timeline.",
    "The JA3 fingerprint and the user agent are tagged by their own types.",
  ],
  screens: ["Events tab", "Observables tab"],
  check: async (h) => {
    const b = await boardOne(h);
    const beacon = (e: Parameters<typeof at>[0]): boolean =>
      /^08:4[345]/.test(e.occurred_at?.slice(11) ?? "") && e.kind === "connection" && e.target?.label === C2;
    return [
      events(b, "Three beacons to the attacker's domain, a minute apart", beacon, 3),
      iocs(b, "The TLS fingerprint is an IOC", [JA3]),
    ];
  },
};

const fallback: Step = {
  id: "CIT-08",
  who: TEAM,
  goal: "Catch the loader's backup channel: it is in the DNS log.",
  board: BOARD,
  clicks: [
    ...part("The beacon's own record", addFindings(handed("T+0022-kibana-beacon-connections.txt"))),
    ...part("The DNS lookups", addFindings(handed("T+0025-kibana-dns-fallback.txt"), { ioc: [FALLBACK, FALLBACK_IP] })),
    openTab("Events"),
  ],
  does: "Adds two searches from Kibana: the beacon's own record, and the DNS lookups. Flags the second domain and its address.",
  look: [
    "The timeline has the lookups at 09:05 and 09:06, to 198.51.100.23.",
    "The second domain is an IOC.",
    "The pasted JSON reads as events with a source and a target.",
    "The events keep the record as it was pasted, for the hunter to read.",
  ],
  screens: ["Events tab", "Stream cards (anatomy and per-card actions)"],
  check: async (h) => {
    const b = await boardOne(h);
    const lookup = (e: Parameters<typeof at>[0]): boolean =>
      at(e, "connection", "09:0") && e.target?.label === FALLBACK_IP;
    return [
      iocs(b, "The backup domain and its address are IOCs", [FALLBACK, FALLBACK_IP]),
      events(b, "Two lookups, at 09:05 and 09:06", lookup, 2),
    ];
  },
};

const hostAnalysis: Step = {
  id: "CIT-09",
  who: "raj",
  goal: "Raj has triaged the machine. Corroborate the loader, and show how it survives a restart.",
  board: BOARD,
  clicks: [
    ...part("The loader starting", addFindings(handed("T+0030-sysmon-eid1-loader.txt"), { noEvents: true })),
    ...part(
      "What has run on the machine",
      addFindings(handed("T+0035-amcache-execution.txt"), { leave: ["cmd.exe", NULL_SHA1], noEvents: true }),
    ),
    ...part(
      "What starts with Windows",
      addFindings(handed("T+0040-registry-runkey-persistence.txt"), { leave: ["onedrive.exe"] }),
    ),
    openTab("Evidence"),
  ],
  does: "As Raj, on Mina's board: adds the Sysmon record, the Amcache list and the registry export, leaving out OneDrive and the empty hash.",
  look: [
    "Raj works on the same board. His cards carry his name, and he shows as here.",
    "The Run key is tagged.",
    "A registry export has no times, so it suggested no events.",
  ],
  screens: ["Stream", "Evidence tab"],
  check: async (h) => {
    const b = await boardOne(h);
    return [
      tags(b, "The Run key is tagged", [RUN_KEY]),
      untagged(b, "OneDrive and the empty hash are left out", ["onedrive.exe", NULL_SHA1]),
      keeps(b, 10),
    ];
  },
};

const webmail: Step = {
  id: "CIT-10",
  who: "raj",
  goal: "Did she open it? The webmail server's access log has the answer. Put it on the timeline.",
  board: BOARD,
  clicks: [
    ...addFindings(handed("T+0045-apache-webmail-click.txt"), {
      leave: ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"],
    }),
    openTab("Events"),
  ],
  does: "As Raj: adds the Apache log with its two requests, and leaves the ordinary browser's user agent out.",
  ask: "Would this list of events overwhelm a junior hunter? If so, what would you leave out first?",
  look: [
    "The download at 08:41:02 and the click on the link at 08:42:40, both from WKS-CORP-14.",
    "Their target is empty: an access log doesn't name its own server.",
    "The whole chain reads in order on the Events tab: delivery, download, execution, beacon, fallback.",
  ],
  screens: ["Events tab"],
  check: async (h): Promise<Found[]> => {
    const b = await boardOne(h);
    const fromHost = (time: string) => (e: Parameters<typeof at>[0]) =>
      at(e, "connection", time) && e.source?.label === HOST;
    return [
      events(b, "The download at 08:41:02, from WKS-CORP-14", fromHost("08:41:02")),
      events(b, "The click at 08:42:40, from WKS-CORP-14", fromHost("08:42:40")),
    ];
  },
};

export const OPENS_THE_HUNT: Chapter = {
  id: "opens-the-hunt",
  title: "Corporate IT opens the hunt",
  minutes: 15,
  steps: [opening, hypothesis, gateway, detection, ingress, netstat, proxyLog, fallback, hostAnalysis, webmail],
};
