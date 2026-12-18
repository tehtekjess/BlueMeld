// Story 1, phases 2 and 3: one intrusion, three boards (ux-testing/01-apt-phishing/script/timeline.md, CIT-11 to
// CIT-18). Raj opens a second board for an alert on the same host and sees it overlaps the first; Dana, the lead, folds
// it in, opens the credential-theft board, and joins the two into a campaign.
import { consolidateInto, linkTo, mindMap, nameCampaign, peek } from "../boards";
import { addEvent, addFindings, bold, dialog, finish, newInvestigation, openTab, part, type Click } from "../clicks";
import type { Hands } from "../hands";
import { found, type Chapter, type Step } from "../story";
import { at, corporate, events, keeps, linked, overlaps, tags, untagged } from "./checks";
import { BEACON_SHA, BOARD_SCREEN, C2, C2_IP, HOST, handed } from "./values";

const DUPLICATE = 2;
const THEFT = 3;
const ALERT = "Beaconing to a rare domain from a finance workstation";
const THEFT_TITLE = "LSASS memory read on the finance workstation";
const DUMP_SHA = "ad0c2d44c60f4f3d252d20aa2d245dd8db45b5e376af23d09d8b30d49f00cc71";
const ROASTED = "HALCYON\\svc-replication";
/** Volatility writes the IPv6 address and its port without brackets, so they read as one address. */
const MERGED_IPV6 = "2001:db8:4f::50:443";
const DC01 = "DC01";

const alert: Step = {
  id: "CIT-11",
  who: "raj",
  goal: "A Splunk notable fires: a finance workstation is beaconing to a rare domain. Open an investigation for it, as if you didn't know it was the same host as Mina's.",
  clicks: [
    ...part("A board for the alert", [
      ...newInvestigation(ALERT),
      ...addFindings(handed("T+0050-splunk-notable-beacon-rare-domain.txt")),
    ]),
    ...part("What it overlaps", peek(1)),
  ],
  does: "As Raj: opens #2 for the alert and adds the notable with its event. BlueMeld says #2 overlaps #1, and Raj peeks at #1 from there.",
  look: [
    "A line in the stream says this board overlaps #1, sharing WKS-CORP-14.",
    "Peek showed #1's events on WKS-CORP-14 without leaving #2.",
    "The attacker's domain and address are IOCs here already: Mina flagged them on #1.",
  ],
  screens: [
    "New investigation dialog — from the investigation space (N or the button)",
    "System cards and overlap (deconfliction) cards",
    "Peek drawer",
  ],
  check: async (h) => {
    const b = await corporate(h, DUPLICATE);
    const beacon = (e: Parameters<typeof at>[0]): boolean =>
      at(e, "other", "09:10") && e.source?.label === HOST && e.target?.label === C2;
    return [keeps(b, 1), events(b, "The alert's beacon, WKS-CORP-14 to the attacker's domain", beacon), overlaps(b, 1)];
  },
};

const consolidate: Step = {
  id: "CIT-12",
  who: "dana",
  goal: "Raj tells you #2 is the same host as #1. Fold #2 into #1, so the work is in one place.",
  board: DUPLICATE,
  clicks: [...consolidateInto(1, "The same host beaconing to the same domain: one intrusion."), openTab("Evidence")],
  does: "As Dana, the lead (only a lead or the Intel cell can merge): consolidates #2 into #1, with the reason, and opens #1.",
  look: [
    "#1 now has the notable as evidence, and its stream says #2 was merged into it, with the reason.",
    "#2 is closed as merged. In the list of investigations, it points to #1.",
  ],
  screens: [BOARD_SCREEN, "Evidence tab"],
  check: async (h) => {
    const [two, one] = await Promise.all([corporate(h, DUPLICATE), corporate(h, 1)]);
    // the notable's own log excerpt: #1 had Splunk's mail gateway log already
    const notable = one.evidence.some(
      (e) => e.caption.startsWith("Log excerpt from Splunk") && e.caption.includes("09:10"),
    );
    return [
      found("#2 is merged", two.status === "merged", two.status),
      linked(one, "#1 records #2 as its duplicate", "duplicate_of", DUPLICATE),
      found("The notable is on #1", notable),
    ];
  },
};

const theft: Step = {
  id: "CIT-13",
  who: "dana",
  goal: "The EDR flags something reading LSASS's memory on the finance workstation. Open an investigation for it, with the detection and its event.",
  clicks: [
    ...part("The detection", [
      ...newInvestigation(THEFT_TITLE),
      ...addFindings(handed("T+0055-falcon-detection-lsass-dump.txt"), { noEvents: true }),
    ]),
    ...part(
      "The theft, on the timeline",
      addEvent({
        at: "2026-06-15T10:15:07Z",
        kind: "Other",
        target: HOST,
        text: "The loader started rundll32, which used comsvcs.dll's MiniDump to read lsass.exe's memory into lsass.dmp.",
      }),
    ),
  ],
  does: "As Dana: opens #3, adds the Falcon detection, and makes the event by hand: the one BlueMeld suggested names no machine.",
  look: [
    "The event is on WKS-CORP-14 at 10:15:07.",
    "The loader, svchost-helper.exe, is the parent: the same loader as on #1.",
    "The dump file's hash is tagged.",
  ],
  ask: "There is no Credential access kind of event, so the theft is made as Other. Should there be one?",
  screens: ["Events tab"],
  check: async (h) => {
    const b = await corporate(h, THEFT);
    return [
      tags(b, "The dump file's hash is tagged", [DUMP_SHA]),
      events(
        b,
        "The LSASS read on WKS-CORP-14 at 10:15",
        (e) => at(e, "other", "10:15:07") && e.target?.label === HOST,
      ),
    ];
  },
};

const memory: Step = {
  id: "CIT-14",
  who: "dana",
  goal: "You are handed a Volatility run against the workstation's memory. Add it: it should tie the same loader to the live channel.",
  board: THEFT,
  clicks: [...addFindings(handed("T+0100-volatility-malfind.txt"), { leave: [MERGED_IPV6] }), openTab("Observables")],
  does: "As Dana: adds malfind and netscan. Leaves out the IPv6 address read with its port stuck on.",
  look: [
    "beacon.dll's hash and the attacker's address are on #3 too.",
    "Volatility's output has no times, so it suggested no events.",
  ],
  screens: ["Observables tab"],
  check: async (h) => {
    const b = await corporate(h, THEFT);
    return [
      tags(b, "beacon.dll's hash and the attacker's address are tagged", [BEACON_SHA, C2_IP]),
      untagged(b, "The address read with its port is left out", [MERGED_IPV6]),
    ];
  },
};

const kerberoast: Step = {
  id: "CIT-15",
  who: "dana",
  goal: "Build the Kerberoasting picture: you are handed the domain controller's 4769 events, a Splunk table of them, and the EDR's view of the loader asking for the tickets.",
  board: THEFT,
  clicks: [
    ...part(
      "The domain controller's events",
      addFindings(handed("T+0105-winsec-4769-kerberoast.txt"), { noEvents: true }),
    ),
    ...part(
      "The tickets, on the timeline",
      addEvent({
        at: "2026-06-15T10:40:03Z",
        kind: "Authentication",
        source: HOST,
        target: DC01,
        text: "WKS-CORP-14 asked DC01 for service tickets for svc-replication, in RC4 (0x17): Kerberoasting.",
      }),
    ),
    ...part("The Splunk table", addFindings(handed("T+0110-splunk-4769-stats.txt"))),
    ...part("The EDR's view", addFindings(handed("T+0115-falcon-eventsearch-kerberoast.txt"))),
    openTab("Observables"),
  ],
  does: "As Dana: adds the three, and makes the ticket requests an event by hand, from the workstation to the domain controller. The account the loader asked tickets for is tagged.",
  look: [
    "HALCYON\\svc-replication is tagged, as the account that was roasted.",
    "The ticket requests at 10:40:03 run from WKS-CORP-14 to DC01.",
    "The Splunk table's Service_Name column isn't read (a known miss); the account comes from the other two.",
  ],
  screens: ["Observables tab", "Events tab"],
  check: async (h) => {
    const b = await corporate(h, THEFT);
    const tickets = (e: Parameters<typeof at>[0]): boolean =>
      at(e, "auth", "10:40:03") && e.source?.label === HOST && e.target?.label === DC01;
    return [
      tags(b, "The roasted account is tagged", [ROASTED]),
      events(b, "The ticket requests, WKS-CORP-14 to DC01 at 10:40:03", tickets),
    ];
  },
};

const logon: Step = {
  id: "CIT-16",
  who: "dana",
  goal: "Show the stolen account in use: you are handed the logon record.",
  board: THEFT,
  clicks: [...addFindings(handed("T+0120-kibana-logon-svc-replication.txt")), openTab("Events")],
  does: "As Dana: adds the 4648 logon, with the movement event BlueMeld reads in it.",
  look: [
    "A lateral movement at 11:02:11, from WKS-CORP-14 to DC01, as svc-replication.",
    "On the network map, the line runs from the workstation to the domain controller.",
  ],
  screens: ["Events tab", "Network map — `/app/w/:wsId?view=map`"],
  check: async (h) => {
    const b = await corporate(h, THEFT);
    const used = (e: Parameters<typeof at>[0]): boolean =>
      at(e, "movement", "11:02") &&
      e.source?.label === HOST &&
      e.target?.label === DC01 &&
      !!e.principal?.value.includes("svc-replication");
    return [events(b, "svc-replication used from WKS-CORP-14 on DC01 at 11:02", used)];
  },
};

const NEW_HYPOTHESIS =
  "A targeted intrusion: the phishing email's loader went on to steal credentials, reading LSASS and Kerberoasting svc-replication (#3). Lateral movement is likely next.";

/** The board's hypothesis changed, from the line under What's next. */
function changeHypothesis(text: string): Click[] {
  const box = "What do you now think is happening, and why?";
  return [
    {
      say: `Click the hypothesis, in the line under ${bold("What's next")}.`,
      do: (page) => page.getByTitle(/^Current hypothesis/).click(),
    },
    {
      say: `Paste this into ${bold(box)}:`,
      paste: text,
      do: (page) => dialog(page).getByRole("textbox", { name: box }).fill(text),
    },
    finish("Record hypothesis"),
  ];
}

const rethink: Step = {
  id: "CIT-17",
  who: "mina",
  goal: "Dana's board shows the same loader stealing credentials. Update your read of what is happening.",
  board: 1,
  clicks: [...changeHypothesis(NEW_HYPOTHESIS), openTab("Summary")],
  does: "As Mina: changes the hypothesis on #1.",
  look: [
    "The line under What's next shows the new hypothesis.",
    "The Summary tab lists both, the first one kept in the history.",
  ],
  screens: ["Plan line, hypothesis bar and merged notice", "Summary tab"],
  check: async (h) => {
    const b = await corporate(h, 1);
    return [
      found(
        "The new hypothesis is recorded, after the first",
        b.hypotheses.length >= 2 && b.hypotheses.some((x) => x.text === NEW_HYPOTHESIS),
        `${b.hypotheses.length} hypotheses`,
      ),
    ];
  },
};

const CAMPAIGN = "SALTWIND - Corporate";
const THEORY =
  "A phishing email put a loader on WKS-CORP-14 (#1). It beacons to cdn.vessel-tracking.example, falls back to DNS, and has stolen credentials: LSASS and a Kerberoasted svc-replication (#3). Next we expect svc-replication to be used to move to other machines.";

interface Campaign {
  name: string;
  board_ids: string[];
  theory_mode: string;
  theory_text: string | null;
}

/** The team's campaign of this name, from its mind map. */
async function campaign(h: Hands, name: string): Promise<Campaign | undefined> {
  const { get } = await h.person("dana");
  const chart = await get<{ campaigns: Campaign[] }>(`/workspaces/${await h.workspace("dana")}/chart`);
  return chart.campaigns.find((c) => c.name === name);
}

const join: Step = {
  id: "CIT-18",
  who: "dana",
  goal: "#1 and #3 are one intrusion. Link them as the same campaign, then name the campaign on the team's mind map and write down what you think is happening.",
  board: THEFT,
  clicks: [
    ...part(
      "The link",
      linkTo(1, "Same campaign", "The same loader on the same workstation: the phish led to the theft."),
    ),
    ...part("The campaign", [mindMap, ...nameCampaign(CAMPAIGN, THEORY)]),
  ],
  does: "As Dana: links #3 to #1 as the same campaign, then on the mind map names the group SALTWIND - Corporate and writes the team's theory.",
  look: [
    "On the mind map, #1 and #3 sit in one outline, labelled SALTWIND - Corporate.",
    "The draft theory BlueMeld wrote is an outline from the boards, as this organization allows no AI model.",
    "The team's own theory is saved, and the panel lists both boards.",
  ],
  screens: [
    "Dialogs and drawers",
    "Mind map (link chart) — `/app/w/:wsId?view=mindmap`",
    "Mind map side panel: Overview and Details — the right side of `?view=mindmap`",
  ],
  check: async (h) => {
    const [three, named, one] = await Promise.all([corporate(h, THEFT), campaign(h, CAMPAIGN), h.boardId("dana", 1)]);
    const holds = !!named && [one, three.id].every((id) => id && named.board_ids.includes(id));
    return [
      linked(three, "#3 and #1 are linked as the same campaign", "same_campaign", 1),
      found(`${CAMPAIGN} holds #1 and #3`, holds, named ? `${named.board_ids.length} boards` : "no such campaign"),
      found(
        "The team's theory is written",
        named?.theory_mode === "own" && named.theory_text === THEORY,
        named?.theory_mode,
      ),
    ];
  },
};

export const ONE_INTRUSION: Chapter = {
  id: "one-intrusion",
  title: "One intrusion, three boards",
  minutes: 20,
  steps: [alert, consolidate, theft, memory, kerberoast, logon, rethink, join],
};
