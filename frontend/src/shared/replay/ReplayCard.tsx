// The replay player's description card: what the step shows (or how to start), its details and
// evidence, and the key to the device icons.
import type { ReactElement, ReactNode } from "react";
import { File, FileText } from "lucide-react";
import { DeviceLegend } from "../map/DeviceLegend";
import type { MapNode, Step } from "../types";
import { fmtUtc } from "../format";

/** A step's kind as the card names it. */
const KIND_LABEL: Readonly<Record<string, string>> = {
  delivery: "Delivery",
  connection: "Connection",
  execution: "Execution",
  auth: "Sign-in",
  persistence: "Persistence",
  credential: "Credential access",
  movement: "Movement",
  discovery: "Discovery",
  exfil: "Exfiltration",
  containment: "Containment",
  other: "Activity",
};

/** Links the card may offer; each returns null when the viewer may not open the target. */
export interface CardLinks {
  evidenceHref?: (id: string) => string | null;
  investigationHref?: (id: string) => string | null;
}

export interface ReplayCardProps extends CardLinks {
  /** The step shown, or null before the first. */
  step: Step | null;
  /** How many steps the replay has. */
  total: number;
  /** The systems on the map, for the device key. */
  nodes: MapNode[];
  /** Also show the analysts' own wording (team and Intel audiences). */
  showAnalystText?: boolean;
}

/** The description card beside (or under) the replay map. */
export function ReplayCard({ step, total, nodes, showAnalystText, ...links }: ReplayCardProps): ReactElement {
  return (
    <aside className="rp-card" aria-live="polite">
      {step ? <StepDetails step={step} showAnalystText={showAnalystText} {...links} /> : <Ready total={total} />}
      <DeviceLegend nodes={nodes} strip className="rp-devices" />
    </aside>
  );
}

function Ready({ total }: { total: number }): ReactElement {
  return (
    <div className="rp-card-empty">
      <div className="rp-card-kind">Ready</div>
      <div className="rp-card-title">
        {total} step{total === 1 ? "" : "s"}
      </div>
      <p className="rp-card-text">Press play (space) to watch what happened, in order. Use the arrow keys to step.</p>
    </div>
  );
}

function StepDetails({
  step,
  showAnalystText,
  evidenceHref,
  investigationHref,
}: { step: Step; showAnalystText?: boolean } & CardLinks): ReactElement {
  const card = step.card;
  const text = card.management_text || (showAnalystText ? card.analyst_text : "") || "";
  // with no plain-language text, `text` is already the analysts' wording: don't show it twice
  const analyst = showAnalystText && card.analyst_text && card.analyst_text !== text;
  return (
    <>
      <KindLine card={card} />
      <div className="rp-card-title">{card.title}</div>
      {text && <p className="rp-card-text">{text}</p>}
      {analyst && <p className="rp-card-analyst">{card.analyst_text}</p>}
      <StepMeta step={step} investigationHref={investigationHref} />
      <Thumbs thumbs={card.evidence_thumbs} evidenceHref={evidenceHref} />
    </>
  );
}

/** The step's kind, how many events it groups, and whether its time is known. */
function KindLine({ card }: { card: Step["card"] }): ReactElement {
  return (
    <div className="rp-card-kind">
      <span className={`rp-kind kind-${card.kind}`}>{KIND_LABEL[card.kind] || card.kind}</span>
      {card.event_count > 1 && <span className="rp-count">{card.event_count} events</span>}
      {card.time_unknown && <span className="rp-count warn">time unknown</span>}
    </div>
  );
}

function Row({ term, mono, children }: { term: string; mono?: boolean; children: ReactNode }): ReactElement {
  return (
    <>
      <dt>{term}</dt>
      <dd className={mono ? "mono" : undefined}>{children}</dd>
    </>
  );
}

function StepMeta({ step, investigationHref }: { step: Step } & Pick<CardLinks, "investigationHref">): ReactElement {
  const c = step.card;
  return (
    <dl className="rp-meta">
      <ReportRows card={c} />
      <Row term="When">{step.t ? fmtUtc(step.t, c.precision) : "Time unknown"}</Row>
      {c.investigation && (
        <Row term="Board">
          <BoardLink board={c.investigation} href={investigationHref?.(c.investigation.id) ?? null} />
        </Row>
      )}
    </dl>
  );
}

/** The technique, the report and who did it. */
function ReportRows({ card: c }: { card: Step["card"] }): ReactElement {
  return (
    <>
      {c.technique && (
        <Row term="Technique">
          <span className="mono">{c.technique.id}</span> {c.technique.gloss}
        </Row>
      )}
      {c.ttp && (
        <Row term="Report">
          <span className="mono">{c.ttp.key}</span>
          {c.ttp.version ? <span className="rp-count">v{c.ttp.version}</span> : null}
        </Row>
      )}
      {c.threat_actor && <Row term="Actor">{c.threat_actor}</Row>}
      {c.actor && c.actor !== c.threat_actor && (
        <Row term="Who" mono>
          {c.actor}
        </Row>
      )}
    </>
  );
}

function BoardLink({ board, href }: { board: { number: number; title: string }; href: string | null }): ReactElement {
  if (!href) return <>{`#${board.number} ${board.title}`}</>;
  return (
    <a href={href}>
      #{board.number} {board.title}
    </a>
  );
}

/** How the card names a piece of evidence that isn't a picture. */
const EVIDENCE_KIND_LABEL: Readonly<Record<string, string>> = { text: "Text excerpt", file: "File", image: "Image" };

type Thumb = Step["card"]["evidence_thumbs"][number];

/** The step's evidence: pictures the viewer may open as thumbnails that share the card's width; text,
 * files and pictures they may not open as full-width rows naming what each is. */
function Thumbs({
  thumbs,
  evidenceHref,
}: {
  thumbs: Step["card"]["evidence_thumbs"];
  evidenceHref: CardLinks["evidenceHref"];
}): ReactElement | null {
  if (!thumbs.length) return null;
  const pictures = thumbs.flatMap((t) => {
    const href = t.kind === "image" ? evidenceHref?.(t.id) : null;
    return href ? [{ ...t, href }] : [];
  });
  const others = thumbs.filter((t) => !pictures.some((p) => p.id === t.id));
  return (
    <div className="rp-evidence">
      {others.map((t) => (
        <EvidenceRow key={t.id} t={t} />
      ))}
      {pictures.length > 0 && (
        <div className="rp-thumbs">
          {pictures.map((t) => (
            <figure key={t.id} className="rp-thumb">
              <img src={t.href} alt={t.caption} />
              <figcaption>{t.caption}</figcaption>
            </figure>
          ))}
        </div>
      )}
    </div>
  );
}

function EvidenceRow({ t }: { t: Thumb }): ReactElement {
  const Icon = t.kind === "text" ? FileText : File;
  return (
    <figure className="rp-doc">
      <Icon size={15} aria-hidden />
      <div className="rp-doc-body">
        <div className="rp-doc-kind">{EVIDENCE_KIND_LABEL[t.kind] ?? t.kind}</div>
        <figcaption>{t.caption}</figcaption>
      </div>
    </figure>
  );
}
