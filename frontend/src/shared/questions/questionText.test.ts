import { describe, expect, it } from "vitest";
import type { Question } from "../types";
import questions from "../../test/fixtures/api/workspace-questions.json";
import { QUESTION_STATUS, questionFor } from "./questionText";

const q = (questions as unknown as Question[])[0]!;
const forWhom = (f: Question["for"]): Question => ({ ...q, for: f });

describe("whom a question is for", () => {
  it.each([
    ["a person, by name", forWhom({ kind: "user", user_id: "usr_a", name: "Alice Hunter" }), "Alice Hunter"],
    ["a person whose name is missing", forWhom({ kind: "user", user_id: "usr_a", name: null }), "one person"],
    [
      "everyone in the team, by its name",
      forWhom({ kind: "team", user_id: null, name: null }),
      "everyone in Blue team 1",
    ],
    [
      "everyone in the Intel cell, by the organization's name for it",
      forWhom({ kind: "intel", user_id: null, name: null }),
      "everyone in the Fusion cell",
    ],
  ])("names %s", (_case, question, expected) => {
    expect(questionFor(question, "Blue team 1", "Fusion cell")).toBe(expected);
  });
});

describe("question status words", () => {
  it.each([
    ["open", "open", "badge-warn"],
    ["answered", "answered", "badge-ok"],
    ["cant", "can't answer", ""],
  ] as const)("shows %s as %j", (status, label, cls) => {
    expect(QUESTION_STATUS[status]).toEqual({ label, cls });
  });
});
