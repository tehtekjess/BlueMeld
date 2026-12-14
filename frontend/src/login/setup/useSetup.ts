// The first-run setup's state: which step is open, what was typed, the server's last refusal, and moving on.
import { useState } from "react";
import { ApiError, errorText } from "@shared/api";
import { codeComplete, passwordProblems, slugProblem, suggestSlug, type Purpose } from "./setupForm";
import { checkSetupCode, setUp, type SetupRequest } from "./setupServer";

/** The open step, or `done` once the organization is made. */
export type SetupStage = "code" | "org" | "admin" | "done";

/** The steps in order; `done` follows the last. */
export const SETUP_STEPS = ["code", "org", "admin"] as const;
/** One of the three steps. */
export type SetupStep = (typeof SETUP_STEPS)[number];

/** What the person typed, across the three steps. */
export interface SetupDraft {
  code: string;
  name: string;
  slug: string;
  /** The slug was typed by hand, so it no longer follows the name. */
  slugTyped: boolean;
  purpose: Purpose;
  adminName: string;
  email: string;
  password: string;
  confirm: string;
}

/** The server's refusal: its status (422, 429, 409, 404) and its sentence. */
export interface Refusal {
  status: number;
  text: string;
}

const EMPTY_DRAFT: SetupDraft = {
  code: "",
  name: "",
  slug: "",
  slugTyped: false,
  purpose: "incidents",
  adminName: "",
  email: "",
  password: "",
  confirm: "",
};

/** The problems with each field of a step, as sentences; a field left out has none. */
export type FieldProblems = Partial<Record<"name" | "slug" | "adminName" | "email" | "password" | "confirm", string>>;

const EMAIL = /^[^\s@]+@[^\s@]+$/;

/** The problems with the fields of `stage`. */
export function problemsOf(stage: SetupStage, d: SetupDraft): FieldProblems {
  if (stage === "org") {
    const slug = slugProblem(d.slug);
    return { ...(d.name.trim() ? {} : { name: "Give the organization a name." }), ...(slug ? { slug } : {}) };
  }
  if (stage !== "admin") return {};
  return {
    ...(d.adminName.trim() ? {} : { adminName: "Type your name, as your teams know you." }),
    ...(EMAIL.test(d.email.trim()) ? {} : { email: "Type the email address you will sign in with." }),
    ...passwordProblems(d),
  };
}

/** The refusal an error carries, as the page shows it. */
function refusalOf(e: unknown): Refusal {
  return { status: e instanceof ApiError ? e.status : 0, text: errorText(e) };
}

/** What Create sends, from the draft. */
function requestOf(d: SetupDraft): SetupRequest {
  return {
    code: d.code,
    organization: { name: d.name.trim(), slug: d.slug, purpose: d.purpose },
    admin: { name: d.adminName.trim(), email: d.email.trim(), password: d.password },
  };
}

export interface SetupFlow {
  stage: SetupStage;
  draft: SetupDraft;
  set: <K extends keyof SetupDraft>(key: K, value: SetupDraft[K]) => void;
  /** Set the organization's name, and the slug with it until the slug is typed by hand. */
  setName: (name: string) => void;
  busy: boolean;
  refusal: Refusal | null;
  /** The open step's field problems, once the person has tried to move on; none before. */
  problems: FieldProblems;
  /** Whether the open step can move on: the code is whole (the other steps say what is missing when tried). */
  ready: boolean;
  next: () => Promise<void>;
  back: () => void;
}

/** The setup's state, from the first step with nothing typed. */
export function useSetup(): SetupFlow {
  const [stage, setStage] = useState<SetupStage>("code");
  const [draft, setDraft] = useState<SetupDraft>(EMPTY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [tried, setTried] = useState(false);
  const set: SetupFlow["set"] = (key, value) => setDraft((d) => ({ ...d, [key]: value }));
  const setName = (name: string): void =>
    setDraft((d) => ({ ...d, name, slug: d.slugTyped ? d.slug : suggestSlug(name) }));
  const go = (to: SetupStage): void => {
    setStage(to);
    setTried(false);
    setRefusal(null);
  };
  const ask = async (call: () => Promise<unknown>, then: SetupStage): Promise<void> => {
    setBusy(true);
    setRefusal(null);
    try {
      await call();
      go(then);
    } catch (e) {
      setRefusal(refusalOf(e));
    } finally {
      setBusy(false);
    }
  };
  const next = async (): Promise<void> => {
    if (busy) return;
    setTried(true);
    if (Object.keys(problemsOf(stage, draft)).length) return;
    if (stage === "code") await ask(() => checkSetupCode(draft.code), "org");
    else if (stage === "org") go("admin");
    else if (stage === "admin") await ask(() => setUp(requestOf(draft)), "done");
  };
  const back = (): void => go(SETUP_STEPS[SETUP_STEPS.findIndex((s) => s === stage) - 1] ?? "code");
  const problems = tried ? problemsOf(stage, draft) : {};
  const ready = stage !== "code" || codeComplete(draft.code);
  return { stage, draft, set, setName, busy, refusal, problems, ready, next, back };
}
