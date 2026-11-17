// The bulletin composer's form: what the editor holds, read from a bulletin and sent back.
import type { Bulletin } from "@shared/types";

/** One released indicator, as the composer edits it. */
export interface Indicator {
  type: string;
  subtype?: string | null;
  value: string;
  note?: string;
}

/** Everything the composer edits. */
export interface BulletinForm {
  title: string;
  body: string;
  what_to_look_for: string;
  target_class: string;
  technique_ids: string[];
  indicators: Indicator[];
  tlp: string;
  all_workspaces: boolean;
  workspace_ids: string[];
  name_source: boolean;
  source_note: string;
  source_ttp_report_ids: string[];
}

/** The body of POST /intel/bulletins and PATCH /intel/bulletins/{id}. Only the Intel lead sends
 * `name_source`. */
export interface BulletinBody {
  title: string;
  body: string;
  what_to_look_for: string;
  target_class: string;
  technique_ids: string[];
  indicators: Indicator[];
  tlp: string;
  all_workspaces: boolean;
  workspace_ids: string[];
  source_note: string;
  source_ttp_report_ids: string[];
  name_source?: boolean;
}

/** The marking a new bulletin starts from. */
export const BULLETIN_DEFAULT_TLP = "GREEN";

export const EMPTY_FORM: BulletinForm = {
  title: "",
  body: "",
  what_to_look_for: "",
  target_class: "",
  technique_ids: [],
  indicators: [],
  tlp: BULLETIN_DEFAULT_TLP,
  all_workspaces: true,
  workspace_ids: [],
  name_source: false,
  source_note: "",
  source_ttp_report_ids: [],
};

/** The form for a saved bulletin. */
export function toForm(b: Bulletin): BulletinForm {
  return {
    title: b.title,
    body: b.body,
    what_to_look_for: b.what_to_look_for,
    target_class: b.target_class,
    technique_ids: b.technique_ids,
    indicators: b.indicators.map((i) => ({
      type: i.type || i.kind || "ip",
      subtype: i.subtype || null,
      value: i.value,
      note: i.note || "",
    })),
    tlp: b.tlp,
    all_workspaces: b.all_workspaces ?? true,
    workspace_ids: b.workspace_ids ?? [],
    name_source: !!b.name_source,
    source_note: b.source_note || "",
    source_ttp_report_ids: (b.sources ?? []).map((x) => x.id),
  };
}

/** What a save sends: indicators without a value are dropped. */
export function toBody(form: BulletinForm, isLead: boolean): BulletinBody {
  const body: BulletinBody = {
    title: form.title,
    body: form.body,
    what_to_look_for: form.what_to_look_for,
    target_class: form.target_class,
    technique_ids: form.technique_ids,
    indicators: form.indicators.filter((i) => i.value.trim()),
    tlp: form.tlp,
    all_workspaces: form.all_workspaces,
    workspace_ids: form.workspace_ids,
    source_note: form.source_note,
    source_ttp_report_ids: form.source_ttp_report_ids,
  };
  if (isLead) body.name_source = form.name_source;
  return body;
}

/** Whether two forms hold the same values (the composer's "unsaved edits" test). */
export function sameForm(a: BulletinForm, b: BulletinForm): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
