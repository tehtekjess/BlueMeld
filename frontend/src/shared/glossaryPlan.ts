// The glossary's words for a team's plan: the plan, its working theory, requirements, questions and their
// investigation plans. The terms' order and the glossary itself are in glossary.ts.
import type { EntryOf } from "./glossaryNames";

/** The glossary's words for a team's plan, each written for the organization's names. */
export const PLAN_ENTRIES = {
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
} satisfies Record<string, EntryOf>;
