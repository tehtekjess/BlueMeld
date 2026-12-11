// The glossary: BlueMeld's own words, each with a plain meaning and a longer explanation, in the
// organization's labels. `Term` shows an entry on hover and focus; the board's keyboard help lists them all.
import { useContext, useMemo } from "react";
import { MeContext } from "./MeProvider";
import type { Labels } from "./types";

/** Every term, in the order the help lists them: values, the work, the writing, the network, other
 * boards, review, requests and releases, then the cells. */
export const TERM_IDS = [
  "observable",
  "ioc",
  "ioc_candidate",
  "evidence",
  "check",
  "event",
  "ttp_report",
  "technique",
  "tactic",
  "hypothesis",
  "assessment",
  "plan",
  "working_theory",
  "requirement",
  "question",
  "investigation_plan",
  "technical_question",
  "technical_summary",
  "management_summary",
  "coach",
  "system",
  "blue_space",
  "grey_space",
  "red_space",
  "subnet",
  "adjacent",
  "consolidate",
  "peek",
  "hop",
  "tlp",
  "version",
  "gap",
  "waiver",
  "completeness",
  "action_request",
  "bulletin",
  "cop",
  "intel_cell",
  "management",
  "gold",
] as const;
export type TermId = (typeof TERM_IDS)[number];

export interface GlossaryEntry {
  /** The term as the screens write it, in the organization's labels ("IOC", "Fusion cell"). */
  term: string;
  /** One plain sentence a newcomer understands. It starts with an ordinary word, so it can follow a colon. */
  short: string;
  /** Two or three sentences: what it is in BlueMeld, and how it differs from its neighbours. */
  long: string;
}

/** The organization's names the entries use, with the defaults for any it leaves empty. */
interface Names {
  intel: string;
  management: string;
  gold: string;
  bulletin: string;
  bulletins: string;
}

function namesOf(l: Partial<Labels>): Names {
  return {
    intel: l.intel_cell || "Intel cell",
    management: l.management || "Management",
    gold: l.gold || "Gold team",
    bulletin: l.bulletin || "Bulletin",
    bulletins: l.bulletins || "Bulletins",
  };
}

type EntryOf = (n: Names) => GlossaryEntry;

/** Each entry, written for the organization's names. */
const ENTRIES: Readonly<Record<TermId, EntryOf>> = {
  observable: () => ({
    term: "Observable",
    short: "A value you found and tagged on the board, such as an IP address, a domain, a file hash or an account.",
    long:
      "BlueMeld spots values like these in what you add and shows them as chips under each card; tagging one makes it " +
      "an observable of this board. Observables link your board to other boards that saw the same values. Most are " +
      "just facts about what happened: the ones that point to the attacker are flagged as IOCs.",
  }),
  ioc: (n) => ({
    term: "IOC",
    short: "An indicator of compromise: an observable that points to the attacker, worth blocking or hunting for.",
    long:
      "Flag an observable as an IOC when it belongs to the attack rather than to your own network, such as the " +
      `attacker's domain or a malware hash. IOCs go out to the teams in ${n.bulletins.toLowerCase()} and in the MISP ` +
      "and STIX exports (files other security tools import). Depending on your organization's settings, your flag " +
      `counts at once, or it makes an IOC candidate that the ${n.intel} confirms.`,
  }),
  ioc_candidate: (n) => ({
    term: "IOC candidate",
    short: `An observable the team flagged as an IOC, waiting for the ${n.intel} to confirm it.`,
    long:
      `Where the ${n.intel} confirms indicators, the team's flag makes a candidate rather than an IOC. It counts as ` +
      `an IOC, in ${n.bulletins.toLowerCase()} and exports, only once the ${n.intel} confirms it; they may also ` +
      "decide it is not one.",
  }),
  evidence: () => ({
    term: "Evidence",
    short: "A file or text kept exactly as it arrived, so anyone can check later that it was never changed.",
    long:
      "BlueMeld hashes evidence on arrival (takes a fingerprint of its exact contents) and never lets it be edited; " +
      "only a lead can tombstone it, which removes the file but keeps its hash and audit trail. Screenshots and " +
      "files are evidence as soon as you add them, and pasted text becomes evidence when you add it as findings, " +
      "promote its card, or make events from it. Events and TTP reports cite evidence as their proof.",
  }),
  check: (n) => ({
    term: "Check",
    short: "A search that found nothing, or that couldn't be run, kept so that nobody runs it again.",
    long:
      "A check records what was looked for, on which platform and data source, over which time span, and what came " +
      "of it: nothing found, or couldn't check and why. It is a card of its own, never evidence; the Summary tab " +
      `lists the board's checks, ${n.management} sees them on the live board, and the coach reads them.`,
  }),
  event: () => ({
    term: "Event",
    short: "One thing that happened at a known time, such as a sign-in, a connection or a program starting.",
    long:
      "An event has a time, a kind, the system it came from and the system it reached, and the evidence that shows " +
      "it. Events make up the board's timeline and play back on the network map. An event only records what " +
      "happened: a TTP report says which technique it was.",
  }),
  ttp_report: (n) => ({
    term: "TTP report",
    short: "A report of one technique the attacker used, once: where, when, and the proof.",
    long:
      "TTP stands for tactics, techniques and procedures. Each report names one ATT&CK technique, the systems " +
      "involved, the time range and the threat actor, and cites the events, observables and evidence behind it. " +
      `You submit it to the ${n.intel}, which reviews it and forwards it to ${n.management}; the board itself is ` +
      "never submitted.",
  }),
  technique: () => ({
    term: "Technique",
    short:
      "How the attacker did something, such as T1566 Phishing, as named in MITRE ATT&CK, the public catalog of attacker techniques.",
    long:
      "ATT&CK numbers its techniques and the sub-techniques under them, such as T1566.001 Spearphishing Attachment. " +
      "Each TTP report covers one technique on one occasion, and the technique's template says what the report " +
      "needs. The technique is how; the tactic is why.",
  }),
  tactic: () => ({
    term: "Tactic",
    short: "The attacker's goal at that step, such as Initial Access or Lateral Movement.",
    long:
      "ATT&CK groups techniques under tactics: the tactic is why, the technique is how. When a technique serves " +
      "more than one tactic, the TTP report asks which one applied here. A team's plan sorts its hypotheses by " +
      "tactic, and marks a tactic not expected when the team expects to find nothing there, with why.",
  }),
  hypothesis: () => ({
    term: "Hypothesis",
    short: "Your best guess at what is happening, written down so the team can test it.",
    long:
      "On a team's plan, a hypothesis says what the actor did at one stage, under its tactic, and its questions " +
      "test it until it is supported or refuted. On a board, it is the team's guess for that investigation, and every " +
      "earlier one is kept. Either is a working guess: the assessment is your considered judgement, with a confidence.",
  }),
  assessment: (n) => ({
    term: "Assessment",
    short:
      "Your judgement of what the adversary is doing and why you believe it; low, medium or high says how sure you are.",
    long:
      "The assessment is the team's considered conclusion, including what would change your mind. The technical " +
      `summary states the facts, and the hypothesis is the working guess. The ${n.intel} adds its own assessment ` +
      "to each TTP report it reviews.",
  }),
  technical_summary: (n) => ({
    term: "Technical summary",
    short: `The team's own account of the investigation, for the team, the ${n.intel} and the coach (BlueMeld's assistant).`,
    long:
      "Two to five sentences: what was observed, on what, when, and what it appears to be; host names and " +
      "indicators are fine. It shows in the board list and helps others spot duplicate work. " +
      `${n.management} never reads it: they read the summary for ${n.management}.`,
  }),
  management_summary: (n) => ({
    term: `Summary for ${n.management}`,
    short: `The plain-language summary ${n.management} reads on its view of the board.`,
    long:
      "Write the impact, the scope, the current status and the next steps, with no indicator values. It is the only " +
      `summary that reaches ${n.management}: the technical summary stays with the team and the ${n.intel}. When ` +
      "the coach (BlueMeld's assistant) is on, it can draft this from your technical summary and assessment.",
  }),
  coach: (n) => ({
    term: "Coach",
    short: "An assistant in BlueMeld that asks the questions a senior analyst would ask about your work.",
    long:
      "On a board it answers @coach and reviews a TTP report; on a team's plan it checks the plan and answers " +
      "questions about it. It changes nothing itself: what it suggests is yours to act on. How much it says depends " +
      `on the coach mode an admin sets, and the ${n.intel} can pause it.`,
  }),
  system: () => ({
    term: "System",
    short: "A machine or service on a network: a laptop, a server, a firewall, or an attacker's server.",
    long:
      "A system can have several identifiers, such as host names and IP addresses, so tagging any one of them " +
      "points to the same system. Events run from one system to another, and each system sits in blue, grey or red " +
      "space on the network map. An IP address is an observable; the machine it belongs to is the system.",
  }),
  blue_space: () => ({
    term: "Blue space",
    short: "Your own network: the systems your team defends.",
    long:
      "Systems in your team's blue subnets and asset lists, and private addresses, land in blue space. Grey space is " +
      "outside your network but not known to be hostile; red space is the attacker's.",
  }),
  grey_space: () => ({
    term: "Grey space",
    short: "Systems outside your network that aren't known to be hostile, such as a public website or a cloud service.",
    long:
      "Public addresses, and systems in grey subnets, land in grey space until someone knows more. Move a system to " +
      "red space when it turns out to be the attacker's, or to blue space when it is yours.",
  }),
  red_space: () => ({
    term: "Red space",
    short: "The attacker's systems, such as the server their malware reports to, or a phishing site.",
    long:
      "A system goes to red space when it sits in a red subnet, when someone moves it there, or when an imported COP " +
      "release marks it as the attacker's. A system moved by hand stays in its space when subnets change.",
  }),
  subnet: () => ({
    term: "Subnet",
    short: "A range of addresses, such as 10.4.3.0/24, that one part of a network uses.",
    long:
      "Each subnet sits in red, grey or blue space, and its systems take its space. On the network map a subnet's " +
      "systems sit together in a tile you can drag as a whole, or collapse into one summary that counts its systems " +
      "and their states.",
  }),
  adjacent: () => ({
    term: "Adjacent board",
    short: "Another board of your team that shares a system or an observable with this one.",
    long:
      "BlueMeld finds adjacent boards for you and counts them under Adjacent. Look before you duplicate work: Peek " +
      "at what you share, Hop to the other board, Link boards that belong together, or Consolidate a duplicate.",
  }),
  consolidate: (n) => ({
    term: "Consolidate",
    short: "Merge a duplicate board into another one, moving all its work across.",
    long:
      "Its cards, events, evidence, observables and TTP reports move to the board that survives, and the duplicate " +
      `becomes read-only and points there. A lead or the ${n.intel} consolidates, and it can't be undone; to keep ` +
      "both boards, link them instead.",
  }),
  peek: () => ({
    term: "Peek",
    short: "See only what another board shares with this one, without leaving your board.",
    long:
      "Peek opens a drawer with the other board's events on the systems you share, its cards that mention shared " +
      "values, and its TTP reports on those systems. You can add its events to your TTP draft from there. Hop goes " +
      "to the whole board instead.",
  }),
  hop: () => ({
    term: "Hop",
    short: "Go to an adjacent board; Alt+← brings you back.",
    long:
      "Each hop leaves a crumb at the top of the board, so you can retrace your steps. Peek shows the overlap " +
      "without leaving: Hop is for when you need the whole board.",
  }),
  tlp: (n) => ({
    term: "TLP",
    short: "A marking, from the Traffic Light Protocol, that says how widely a report may be shared.",
    long:
      "From most to least restricted: RED, AMBER+STRICT, AMBER, GREEN and CLEAR. The " +
      `${n.intel} marks each version it sends to ${n.management}, and people see only the versions their ` +
      "clearance allows.",
  }),
  version: (n) => ({
    term: "Version",
    short: `The frozen copy of a TTP report that ${n.management} reads and decides on.`,
    long:
      `Each time the ${n.intel} lead forwards a report to ${n.management}, BlueMeld freezes it as a new version ` +
      "(v1, v2, …) with its own TLP marking and summary. The live report can change again afterwards; earlier " +
      "versions stay readable as they were.",
  }),
  gap: () => ({
    term: "Gap",
    short: "Something the technique's template asks for that the report doesn't have yet.",
    long:
      "Each technique has a template that says what a good report needs. A required gap blocks Submit until you " +
      "fill it or waive it; a recommended one only makes the report weaker. Click a gap to jump to its field.",
  }),
  waiver: (n) => ({
    term: "Waiver",
    short: "A reason why a required item doesn't apply to this report, so it no longer blocks Submit.",
    long:
      "Waive a gap when the item can't apply, not when it is just hard to find: the " +
      `${n.intel} sees your reason. Check stores the gaps first so they can be waived, and Undo lifts a waiver.`,
  }),
  completeness: () => ({
    term: "Completeness",
    short: "How much of what the technique's template requires the report already has.",
    long:
      "The bar counts the required items met. The report can be submitted once every required gap is filled or " +
      "waived; recommended items don't block it, but each one met makes it stronger.",
  }),
  action_request: (n) => ({
    term: "Action request",
    short: "A request to act on a system or a value, such as isolating a host or blocking an address.",
    long:
      `Raise it from an open board. The ${n.intel} endorses it, ${n.management} approves it, and the ${n.gold} ` +
      "(or the team named for that action) carries it out while the hunt goes on.",
  }),
  bulletin: (n) => ({
    term: n.bulletin,
    short: `A release from the ${n.intel} to the teams, with indicators, techniques and advice.`,
    long:
      `${n.bulletins} arrive on their own page, each with a TLP marking, and you can start a board from one to ` +
      `hunt for what it describes. A TTP report goes up to ${n.management}; a ${n.bulletin.toLowerCase()} goes out ` +
      "to the teams.",
  }),
  cop: (n) => ({
    term: "COP",
    short: `The common operating picture: the organization's network map, built by the ${n.intel}.`,
    long:
      `The ${n.intel} releases it to the teams in numbered versions. Import a release on the Environment page to ` +
      "add its systems to your own map.",
  }),
  plan: (n) => ({
    term: "Plan",
    short: "Your team's first page: what it thinks is happening, what it knows, and what it is asked to find out.",
    long:
      "It holds the team's working theory, what it knows, the requirements, and its hypotheses by tactic with the " +
      "questions that test them, in the order they are worked. On an investigation's Summary, Plan lists the questions " +
      `it works. The ${n.intel} and ${n.management} read every team's plan and decide what a team member suggests.`,
  }),
  working_theory: (n) => ({
    term: "Working theory",
    short: "The team's account of the whole incident so far, kept up to date as the answers come in.",
    long:
      "A hypothesis is a guess on one board; the working theory joins them up for the incident. Anyone on the " +
      `team suggests a change, and ${n.management} or the ${n.intel} approves it; every earlier version is kept.`,
  }),
  requirement: (n) => ({
    term: "Requirement",
    short: `Something ${n.management} needs to know about the incident, such as whether data is leaving the network.`,
    long:
      `${n.management} keeps a short list of them, in order, with why each matters; anyone else suggests one. ` +
      `${n.management} and the ${n.intel} answer each, for the incident or for one team, with how sure they are.`,
  }),
  question: (n) => ({
    term: "Question",
    short: "Something the team has to find out, to test one of its hypotheses or to answer a requirement.",
    long:
      "Questions sit on the team's plan in the order they are worked, by priority, each with an owner and an " +
      `investigation plan. ${n.management} or the ${n.intel} answers it from what the team finds, and anyone can say ` +
      "it is not actually answered. It is not a question one team asks another on the mind map.",
  }),
  investigation_plan: () => ({
    term: "Investigation plan",
    short: "How the team sets about answering one question on its plan.",
    long:
      "It breaks the question down into technical questions, each with where to look, what to run there and what came " +
      "back. It needs no investigation: one is opened for what takes evidence, observables or a TTP report.",
  }),
  technical_question: (n) => ({
    term: "Technical question",
    short: "A small question that a search, or a look at a system, can answer.",
    long:
      "It belongs to the investigation plan of a bigger question, and lists the sources to look in and the queries or " +
      "actions to run on each. An investigation linked to the question can work it, and what came of a query can cite " +
      `that investigation's cards. ${n.management} or the ${n.intel} answers the bigger question from what the team finds.`,
  }),
  intel_cell: (n) => ({
    term: n.intel,
    short: "The threat-intelligence analysts who review every TTP report before it goes further.",
    long:
      "They vet and enrich the reports the teams submit, then return them with questions or forward them to " +
      `${n.management}. They also decide on IOCs, publish ${n.bulletins.toLowerCase()}, and build the COP.`,
  }),
  management: (n) => ({
    term: n.management,
    short: "The leaders who read the finished TTP reports and decide on them.",
    long:
      `${n.management} reads versions, never the live reports: they accept each one or return it with questions, ` +
      `and approve or deny action requests. They see a board only through a read-only view and its summary for ` +
      `${n.management}.`,
  }),
  gold: (n) => ({
    term: n.gold,
    short: "The tool specialists who answer platform questions and carry out approved actions.",
    long:
      `Ask the ${n.gold} (G) when you need help with a tool, such as writing a query in a platform you don't know. ` +
      `When ${n.management} approves an action request, the ${n.gold} carries it out and records whether it worked.`,
  }),
};

export type Glossary = Readonly<Record<TermId, GlossaryEntry>>;

/** Every entry, written with the organization's `labels` (the defaults for any it leaves empty). */
export function glossary(labels: Partial<Labels>): Glossary {
  const n = namesOf(labels);
  return Object.fromEntries(TERM_IDS.map((id) => [id, ENTRIES[id](n)])) as Record<TermId, GlossaryEntry>;
}

/** The glossary in the signed-in organization's labels. The board's `b.labels` are the same labels (the board
 * header carries the organization's). Outside MeProvider, the default labels. */
export function useGlossary(): Glossary {
  const labels = useContext(MeContext)?.me.org.labels;
  return useMemo(() => glossary(labels ?? {}), [labels]);
}
