// A board card: its header (author, kind, time, the edited label, actions), its body (text with chips, an image,
// a file, an event, a check's details, a query's search), its evidence line, and its chips. Shared by every view of
// a board.
import type { DragEvent, ReactElement, ReactNode } from "react";
import { AlertTriangle, Bot, FileText, Lock, Pin, ShieldCheck } from "lucide-react";
import type { Card, TimelineEvent } from "../types";
import { ago, bytes, fmtTime } from "../format";
import { Avatar } from "../ui/Avatar";
import { cx } from "../ui/cx";
import { metaSuggestion } from "./cardMeta";
import { CheckDetails } from "./CheckDetails";
import { cardChips, type ChipHandler } from "./chips";
import { ChipRow } from "./ChipRow";
import { ChipText } from "./ChipText";
import type { CoachLinks } from "./coachLinks";
import { CoachText } from "./CoachText";
import { EditedLabel } from "./EditedLabel";
import { evidenceDownloadUrl, evidenceUrl } from "./evidence";
import { EventSummary } from "./EventSummary";
import { KindTag } from "./KindTag";
import { ROLE_BADGE } from "./roleBadge";
import { SearchLine } from "./SearchLine";
import { SuggestionLine } from "./SuggestionLine";
import { SystemCard } from "./SystemCard";

/** The start of a replied-to card shown above the reply. */
const REPLY_PREVIEW_CHARS = 120;
/** The start of a tombstoned evidence's hash. */
const TOMBSTONE_HASH_CHARS = 16;
/** The end of an evidence id that names it on the card. */
const EVIDENCE_ID_TAIL_CHARS = 8;
/** The start of the evidence hash on the card. */
const EVIDENCE_HASH_CHARS = 10;

export interface CardViewProps {
  card: Card;
  labels: Record<string, string>;
  event?: TimelineEvent | null;
  /** The ids of the values tagged on the board, when the view knows them: an event's value that isn't one is untagged. */
  onBoard?: ReadonlySet<string>;
  onChip?: ChipHandler;
  chipsDisabled?: boolean;
  /** How to tag a value, shown after the chips when some are untagged. */
  chipHint?: ReactNode;
  /** Shown in the header when the card is anchored to a TTP report (e.g. its key). */
  anchor?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  replyTo?: Card | null;
  /** Replaces the body while the card is being edited. */
  editing?: ReactNode;
  selected?: boolean;
  draggable?: boolean;
  onDragStart?: (e: DragEvent) => void;
  presence?: ReactNode;
  /** On the board: what a coach card's answer may open. */
  coachLinks?: CoachLinks;
}

function AuthorAvatar({ card }: { card: Card }): ReactElement {
  if (card.author_role === "coach")
    return (
      <span className="avatar" style={{ background: "var(--k-coach)" }}>
        <Bot size={13} />
      </span>
    );
  return <Avatar id={card.author_id} name={card.author_name} size={22} />;
}

function CardHeader({ card, labels, anchor, presence, actions }: CardViewProps): ReactElement {
  // the coach's name already says what its badge would
  const role = card.author_role === "coach" ? undefined : ROLE_BADGE[card.author_role];
  return (
    <header className="bcard-head">
      <AuthorAvatar card={card} />
      <span className="bcard-author">{card.author_name || "Unknown"}</span>
      {role && <span className={`badge ${role.cls}`}>{role.label(labels)}</span>}
      <KindTag card={card} />
      {anchor}
      {card.pinned && <Pin size={12} className="faint" aria-label="Pinned" />}
      <span className="spacer" />
      {presence}
      {card.locked_by_name && (
        <span className="badge badge-warn" title={`${card.locked_by_name} is editing`}>
          <Lock size={10} /> {card.locked_by_name}
        </span>
      )}
      <time className="bcard-time" dateTime={card.created_at} title={fmtTime(card.created_at, { seconds: true })}>
        {ago(card.created_at)}
      </time>
      <EditedLabel card={card} />
      {actions && <span className="bcard-actions">{actions}</span>}
    </header>
  );
}

function ReplyQuote({ replyTo }: { replyTo: Card }): ReactElement {
  return (
    <div className="bcard-reply">
      ↪ {replyTo.author_name}: {replyTo.body.slice(0, REPLY_PREVIEW_CHARS)}
      {replyTo.body.length > REPLY_PREVIEW_CHARS ? "…" : ""}
    </div>
  );
}

function Tombstoned({ card }: { card: Card }): ReactElement {
  const reason = card.evidence?.tombstone_reason;
  return (
    <div className="callout small">
      <AlertTriangle size={14} /> Evidence tombstoned
      {reason ? `: ${reason}` : ""}. Hash {card.evidence?.sha256.slice(0, TOMBSTONE_HASH_CHARS)}… and the audit trail
      remain.
    </div>
  );
}

/** Excerpts, queries and text files keep their layout. */
function isMono(card: Card): boolean {
  if (card.kind === "excerpt" || card.kind === "query") return true;
  return card.kind === "file" && !!card.evidence?.mime.startsWith("text/");
}

/** An evidence card's screenshot, or its file to download. */
function EvidenceMedia({ evidence }: { evidence: Card["evidence"] }): ReactElement {
  return (
    <>
      {evidence?.kind === "image" && (
        <a href={evidenceUrl(evidence.id)} target="_blank" rel="noreferrer" className="bcard-image">
          <img
            src={evidenceUrl(evidence.id)}
            alt={evidence.caption || evidence.filename || "screenshot"}
            loading="lazy"
          />
        </a>
      )}
      {evidence?.kind === "file" && (
        <a className="bcard-file" href={evidenceDownloadUrl(evidence.id)}>
          <FileText size={16} /> {evidence.filename} <span className="muted small">{bytes(evidence.size)}</span>
        </a>
      )}
    </>
  );
}

/** What a check or a query card adds under its text: the check's outcome and search, the query's span and link. */
function KindDetails({ card }: { card: Card }): ReactElement | null {
  if (card.kind === "check") return <CheckDetails card={card} />;
  if (card.kind === "query") return <SearchLine meta={card.meta} />;
  return null;
}

/** Why a coach card's questions come from the question bank, when it is the asker's used-up model allowance. */
const ALLOWANCE_NOTES: Readonly<Record<string, string>> = {
  hour: "The model allowance for this hour is used, so these questions come from the question bank.",
  day: "The model allowance for today is used, so these questions come from the question bank.",
};

/** A card's text: the coach's formatted, anyone else's with its chips. */
function CardText({ card, onChip, coachLinks }: Pick<CardViewProps, "card" | "onChip" | "coachLinks">): ReactElement {
  if (card.kind !== "coach")
    return <ChipText text={card.body} chips={card.chips} onChip={onChip} mono={isMono(card)} />;
  const note = ALLOWANCE_NOTES[String(card.meta.allowance)];
  const reasons = Array.isArray(card.meta.reasons) ? card.meta.reasons.map(String) : [];
  return (
    <>
      {note && <p className="coach-note muted small">{note}</p>}
      <CoachText text={card.body} links={coachLinks} />
      {reasons.length > 0 && <CoachReasons reasons={reasons} />}
    </>
  );
}

/** Why the question bank asked each question, in order, folded away until opened. */
function CoachReasons({ reasons }: { reasons: readonly string[] }): ReactElement {
  return (
    <details className="coach-why">
      <summary>Why these questions</summary>
      <ol>
        {reasons.map((r, i) => (
          <li key={i}>{r.charAt(0).toUpperCase() + r.slice(1)}.</li>
        ))}
      </ol>
    </details>
  );
}

/** The event an event card shows; null for any other card, and until the event is loaded. */
function shownEvent({ card, event }: Pick<CardViewProps, "card" | "event">): TimelineEvent | null {
  return card.kind === "event" ? (event ?? null) : null;
}

/** The card's own content: its event, its text with chips, its image or file, a check's or a query's details. */
function CardContent({
  card,
  event,
  onChip,
  coachLinks,
}: Pick<CardViewProps, "card" | "event" | "onChip" | "coachLinks">): ReactElement {
  const ev = shownEvent({ card, event });
  return (
    <>
      {ev ? <EventSummary ev={ev} valuesBelow /> : null}
      {card.body && !ev && <CardText card={card} onChip={onChip} coachLinks={coachLinks} />}
      <EvidenceMedia evidence={card.evidence} />
      <KindDetails card={card} />
    </>
  );
}

function EvidenceLine({ evidence }: { evidence: NonNullable<Card["evidence"]> }): ReactElement {
  return (
    <div className="bcard-evidence">
      <ShieldCheck size={12} /> Evidence <span className="mono">{evidence.id.slice(-EVIDENCE_ID_TAIL_CHARS)}</span>
      {evidence.caption && <span className="ellipsis">· {evidence.caption}</span>}
      <span className="mono faint" title={`SHA-256 ${evidence.sha256}`}>
        sha256:{evidence.sha256.slice(0, EVIDENCE_HASH_CHARS)}…
      </span>
      {evidence.management_visible && <span className="badge badge-info">management-visible</span>}
    </div>
  );
}

function isTombstoned(card: Card): boolean {
  return !!card.meta.tombstoned || !!card.evidence?.tombstoned;
}

function cardClass(card: Card, selected: boolean | undefined): string {
  return cx(
    "bcard",
    `bcard-${card.kind}`,
    `role-${card.author_role}`,
    card.pinned && "pinned",
    selected && "selected",
    card.locked_by && "locked",
  );
}

/** The chip row under the text: not while editing, and not on the coach's cards. */
function CardChips(props: CardViewProps): ReactElement | null {
  const { card, editing, onChip, chipsDisabled, chipHint } = props;
  if (editing || card.kind === "coach") return null;
  const chips = cardChips(card, shownEvent(props), props.onBoard);
  return <ChipRow chips={chips} onChip={onChip} disabled={chipsDisabled} hint={chipHint} />;
}

/** A board card. A system card renders as a one-line notice instead. */
export function CardView(props: CardViewProps): ReactElement {
  const { card, editing, replyTo, footer } = props;
  if (card.kind === "system") return <SystemCard card={card} actions={props.actions} />;
  const tombstoned = isTombstoned(card);
  const suggestion = metaSuggestion(card.meta);
  return (
    <article
      className={cardClass(card, props.selected)}
      data-card-id={card.id}
      draggable={props.draggable}
      onDragStart={props.onDragStart}
    >
      <CardHeader {...props} />
      {replyTo && <ReplyQuote replyTo={replyTo} />}
      <div className="bcard-body">
        {editing ?? (tombstoned ? <Tombstoned card={card} /> : <CardContent {...props} />)}
      </div>
      {suggestion && <SuggestionLine s={suggestion} />}
      {card.evidence && !tombstoned && <EvidenceLine evidence={card.evidence} />}
      <CardChips {...props} />
      {footer}
    </article>
  );
}
