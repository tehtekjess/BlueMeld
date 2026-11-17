// Whose authority an approval of an action request rests on (SPEC 2.9): the words for it, the form's draft,
// and the body the approve route takes. Mirrors backend/bluemeld/actions/authority.py.
import { fmtTime } from "@shared/format";
import type { ActionAuthority, ActionRequest } from "@shared/types";

/** How an authority given outside BlueMeld came, as a choice and as words in a sentence. */
export const AUTHORITY_VIA: Readonly<Record<string, { label: string; words: string }>> = {
  in_person: { label: "In person", words: "in person" },
  call: { label: "Phone or video call", words: "by phone or video call" },
  chat: { label: "Chat or message", words: "by chat or message" },
  email: { label: "Email", words: "by email" },
  meeting: { label: "Meeting", words: "in a meeting" },
  ticket: { label: "Ticket or change request", words: "by ticket or change request" },
  other: { label: "Another way", words: "another way" },
};

/** The authority as words ("on Dana Reyes's instruction, by phone or video call, 19 Oct 08:30"), or "" for the
 * approver's own. */
export function authoritySentence(a: ActionAuthority | null | undefined): string {
  if (!a?.via) return "";
  const how = `${AUTHORITY_VIA[a.via]?.words ?? a.via}${a.at ? `, ${fmtTime(a.at)}` : ""}`;
  const ref = a.ref ? ` (${a.ref})` : "";
  return a.kind === "customer"
    ? `with the customer's approval: ${a.by}, ${how}${ref}`
    : `on ${a.by}'s instruction, ${how}${ref}`;
}

/** The authority form as typed. `at` is a datetime-local value in the browser's time zone, or "" for now (the
 * server's clock, so a browser whose clock runs ahead never sends a time "in the future"). */
export interface AuthorityDraft {
  kind: "delegated" | "customer";
  by: string;
  via: string;
  ref: string;
  at: string;
}

/** A minute as a datetime-local input shows it, in the browser's time zone. */
const MINUTES_OFFSET_MS = 60_000;
/** "YYYY-MM-DDTHH:mm": the length of a datetime-local value to the minute. */
const LOCAL_MINUTE_CHARS = 16;
export function localMinute(d: Date = new Date()): string {
  return new Date(d.getTime() - d.getTimezoneOffset() * MINUTES_OFFSET_MS).toISOString().slice(0, LOCAL_MINUTE_CHARS);
}

/** A fresh draft: the customer's when the action needs it, else the delegated one, given now. */
export function newAuthority(customerOnly: boolean): AuthorityDraft {
  return { kind: customerOnly ? "customer" : "delegated", by: "", via: "", ref: "", at: "" };
}

/** Whether the draft must say who gave the authority and how: always for the customer's, and for a delegated
 * one that is not the approver's own (the Intel lead acting on the incident commander's word). */
export function authorityNamesSomeone(d: AuthorityDraft, delegatedIsOwn: boolean): boolean {
  return d.kind === "customer" || !delegatedIsOwn;
}

/** Why the draft can't be sent, or null when it can. */
export function authorityProblem(d: AuthorityDraft, delegatedIsOwn: boolean): string | null {
  if (!authorityNamesSomeone(d, delegatedIsOwn)) return null;
  if (!d.by.trim())
    return d.kind === "customer" ? "Say who at the customer approved it" : "Say whose instruction it was";
  if (!d.via) return "Say how it was given";
  if (d.at && new Date(d.at).getTime() > Date.now() + MINUTES_OFFSET_MS) return "The time can't be in the future";
  return null;
}

/** The approve route's `authority`: none for the approver's own (the server records it), else what was typed. */
export function authorityBody(d: AuthorityDraft, delegatedIsOwn: boolean): ActionAuthority | undefined {
  if (!authorityNamesSomeone(d, delegatedIsOwn)) return undefined;
  const body = { kind: d.kind, by: d.by.trim(), via: d.via, ref: d.ref.trim() };
  return d.at ? { ...body, at: new Date(d.at).toISOString() } : body;
}

/** Whether `userId` wrote what the request asks for: raised it, or resubmitted it since. Such a person decides
 * nothing on it unless the organization allows it (SPEC 2.9). */
export function wroteRequest(a: ActionRequest, userId: string): boolean {
  return (
    a.raised_by === userId ||
    a.history.some((h) => h.by === userId && (h.action === "raised" || h.action === "resubmitted"))
  );
}
