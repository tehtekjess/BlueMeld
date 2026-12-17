// The glossary's words for the work on a board: values, the work and the writing, and the coach. The terms'
// order and the glossary itself are in glossary.ts.
import type { EntryOf } from "./glossaryNames";

/** The glossary's words for the work on a board, each written for the organization's names. */
export const WORK_ENTRIES = {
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
      "An event says what happened and when, which system it came from, which one it reached, and what evidence shows " +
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
} satisfies Record<string, EntryOf>;
