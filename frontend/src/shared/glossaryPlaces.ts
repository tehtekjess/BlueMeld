// The glossary's words for the network, other boards, review, requests and releases, and the cells. The terms'
// order and the glossary itself are in glossary.ts.
import type { EntryOf } from "./glossaryNames";

/** The glossary's words for the network, other boards, review, requests and releases, and the cells. The terms' order and the glossary itself are in glossary.ts., each written for the organization's names. */
export const PLACE_ENTRIES = {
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
} satisfies Record<string, EntryOf>;
