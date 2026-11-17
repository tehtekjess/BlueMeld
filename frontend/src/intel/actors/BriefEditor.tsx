import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Save, Send } from "lucide-react";
import { useLabels } from "@shared/auth";
import { ago } from "@shared/format";
import { toast } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { Field } from "@shared/ui/Field";
import { Tlp } from "@shared/ui/Tlp";
import { useExclusiveSubmit } from "@shared/ui/useSubmit";
import type { ActorProfile } from "@shared/types";
import { TlpSelect } from "../common/TlpSelect";
import { DEFAULT_TLP } from "../constants";
import { ik } from "../keys";
import { saveBrief } from "./data";
import { PublishBriefModal } from "./PublishBriefModal";
import { SummaryView } from "./SummaryView";

/** The brief's writes, which run one at a time. */
type BriefWrite = "save" | "publish";

interface BriefDraft {
  text: string;
  tlp: string;
}

/** The brief as the server has it. */
function savedBrief(a: ActorProfile): BriefDraft {
  return { text: a.brief?.text || "", tlp: a.brief?.tlp || DEFAULT_TLP };
}

interface BriefEditorProps {
  a: ActorProfile;
  isLead: boolean;
  onPublished: () => void;
}

/** The live brief (any Intel analyst saves; the Intel lead publishes an immutable version). */
export function BriefEditor({ a, isLead, onPublished }: BriefEditorProps): ReactElement {
  const labels = useLabels();
  const qc = useQueryClient();
  const [text, setText] = useState(() => savedBrief(a).text);
  const [tlp, setTlp] = useState(() => savedBrief(a).tlp);
  const base = useRef(savedBrief(a));
  const [publish, setPublish] = useState(false);
  // Save and Publish… (which saves first) run one at a time, so the brief is never saved twice at once
  const { running, run } = useExclusiveSubmit<BriefWrite>();
  const dirty = text !== base.current.text || tlp !== base.current.tlp;
  // When the saved brief changes (someone saved it), take it over in each field without unsaved edits,
  // so a save never sends a stale value back. The effect is keyed on the save time only; it reads the
  // latest actor through `latest`.
  const latest = useRef(a);
  useLayoutEffect(() => {
    latest.current = a;
  });
  const savedAt = a.brief?.updated_at;
  useEffect(() => {
    const next = savedBrief(latest.current);
    const prev = base.current;
    setText((t) => (t === prev.text ? next.text : t));
    setTlp((v) => (v === prev.tlp ? next.tlp : v));
    base.current = next;
  }, [savedAt]);
  /** Save the brief; a failure rejects (and `run` toasts it). */
  const save = async () => {
    const b = await saveBrief(a.id, text, tlp);
    base.current = { text: b.text, tlp: b.tlp };
    void qc.invalidateQueries({ queryKey: ik.actor(a.id) });
    toast("Brief saved");
  };
  const handleSave = () => run("save", save);
  const handlePublish = () =>
    run("publish", async () => {
      if (dirty) await save();
      setPublish(true);
    });
  return (
    <div className="brief-grid">
      <section className="panel panel-pad col" style={{ gap: 12 }}>
        <Field
          label="Brief"
          hint={`What ${labels.management} should know about this actor: who they target, how they operate, what to expect next. Plain language.`}
        >
          <AutoTextarea value={text} onChange={(e) => setText(e.target.value)} minRows={10} maxRows={40} />
        </Field>
        <div className="row-wrap">
          <Field label="TLP">
            <TlpSelect value={tlp} onChange={(v) => setTlp(v || DEFAULT_TLP)} allowEmpty={false} />
          </Field>
          <span className="spacer" />
          <span className="muted small">
            {a.brief?.updated_at ? `Saved ${ago(a.brief.updated_at)}` : "Not saved yet"}
          </span>
          <BriefButtons
            dirty={dirty}
            hasText={!!text.trim()}
            isLead={isLead}
            running={running}
            onSave={handleSave}
            onPublish={handlePublish}
          />
        </div>
        {!isLead && (
          <div className="muted small">
            Only the {labels.intel_cell} lead publishes briefs to {labels.management}.
          </div>
        )}
      </section>
      <BriefAside a={a} />
      {publish && <PublishBriefModal a={a} tlp={tlp} onClose={() => setPublish(false)} onDone={onPublished} />}
    </div>
  );
}

interface BriefButtonsProps {
  dirty: boolean;
  /** The brief has text to publish. */
  hasText: boolean;
  isLead: boolean;
  /** The write in flight, if any. */
  running: BriefWrite | null;
  onSave: () => void;
  onPublish: () => void;
}

/** Save and (for the lead) Publish…, which saves first: both are disabled while either is in flight. */
function BriefButtons({ dirty, hasText, isLead, running, onSave, onPublish }: BriefButtonsProps): ReactElement {
  return (
    <>
      <Button
        icon={<Save size={14} />}
        busy={running === "save"}
        disabled={!dirty || running !== null}
        onClick={onSave}
      >
        {dirty ? "Save" : "Saved"}
      </Button>
      {isLead && (
        <Button
          variant="primary"
          icon={<Send size={14} />}
          busy={running === "publish"}
          disabled={!hasText || running !== null}
          onClick={onPublish}
        >
          Publish…
        </Button>
      )}
    </>
  );
}

/** What publishing carries, the latest published version, and the actor's summary. */
function BriefAside({ a }: { a: ActorProfile }): ReactElement {
  const labels = useLabels();
  const latest = a.brief_versions[0];
  return (
    <aside className="panel panel-pad col" style={{ gap: 10 }}>
      <div className="section-title">What a published brief carries</div>
      <p className="small" style={{ margin: 0 }}>
        The brief text, its TLP, a change note, and a snapshot of every version for this actor at or below that TLP:
        techniques, systems, and the actor replay. {labels.management} acknowledges each published brief.
      </p>
      {latest ? (
        <div className="small">
          Latest: <b>v{latest.number}</b> <Tlp tlp={latest.tlp} /> {ago(latest.published_at)} by{" "}
          {latest.published_by_name}
          <div className="muted">{latest.change_note}</div>
        </div>
      ) : (
        <div className="muted small">Never published.</div>
      )}
      <SummaryView s={a.summary} />
    </aside>
  );
}
