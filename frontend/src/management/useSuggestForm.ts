// State and choices of the "Suggest a change to a report" dialog: which report, add or remove,
// which detail (observable), where it belongs on the report, and why.
import { useMemo, useState } from "react";
import type { UseQueryResult } from "@tanstack/react-query";
import { obsLabel } from "@shared/observables/labels";
import type { FormField, ManagementInvestigation, TTPSnapshot, VersionDetail } from "@shared/types";
import type { ReportOption } from "./CommentBox";
import { useLiveInvestigation, useVersion } from "./data";

export type SuggestType = "tie_observable" | "untie_observable";

/** A detail (observable) the suggestion can name. */
export interface ObservableChoice {
  id: string;
  type: string;
  subtype: string | null;
  value: string;
}

/** The request body of a suggestion (POST /management/investigations/{id}/comments). */
export interface SuggestionRequest {
  body: string;
  version_id: string;
  suggestion: { type: SuggestType; observable_id: string; field_key?: string };
}

export interface SuggestFormOptions {
  invId: string;
  /** The report to preselect; the investigation's first report otherwise. */
  versionId?: string;
  observableId?: string;
  initialType?: SuggestType;
}

export interface SuggestForm {
  live: UseQueryResult<ManagementInvestigation>;
  /** The chosen report: its details are the choices when removing, and mark those already on it when adding;
   * its fields are where an added detail can go. */
  version: UseQueryResult<VersionDetail>;
  verId: string;
  type: SuggestType;
  obs: string;
  field: string;
  filter: string;
  body: string;
  /** Details already on the chosen report. */
  onReport: ReadonlySet<string>;
  choices: ObservableChoice[];
  /** Observable fields of the report where the chosen detail could go. */
  fields: FormField[];
  versionOptions: ReportOption[];
  valid: boolean;
  chooseReport: (versionId: string) => void;
  chooseType: (type: SuggestType) => void;
  setObs: (id: string) => void;
  setField: (key: string) => void;
  setFilter: (text: string) => void;
  setBody: (text: string) => void;
  request: () => SuggestionRequest;
}

/** The dialog's state, the choices derived from the investigation and the chosen report, and the request. */
export function useSuggestForm(options: SuggestFormOptions): SuggestForm {
  const live = useLiveInvestigation(options.invId);
  const reports = reportsWithVersions(live.data);
  const s = useSuggestState(options);
  const verId = s.ver || reports[0]?.version_id || "";
  const version = useVersion(verId || undefined);
  const snap = version.data?.snapshot;
  const onReport = useMemo(() => new Set((snap?.observables ?? []).map((o) => o.observable_id)), [snap]);
  const choices = useMemo(
    () => observableChoices(s.type, live.data, snap, s.filter),
    [s.type, live.data, snap, s.filter],
  );
  const selected = choices.find((o) => o.id === s.obs) ?? live.data?.observables.find((o) => o.id === s.obs);
  return {
    live,
    version,
    verId,
    type: s.type,
    obs: s.obs,
    field: s.field,
    filter: s.filter,
    body: s.body,
    onReport,
    choices,
    fields: fieldsFor(snap, selected),
    versionOptions: versionOptionsFor(options.versionId, reports, version.data),
    valid: isComplete(verId, s.obs, s.type, onReport),
    chooseReport: (id) => {
      s.setVer(id);
      s.setField("");
    },
    chooseType: (t) => {
      s.setType(t);
      s.setObs(t === "tie_observable" || onReport.has(s.obs) ? s.obs : "");
      s.setField("");
    },
    setObs: s.setObs,
    setField: s.setField,
    setFilter: s.setFilter,
    setBody: s.setBody,
    request: () => ({
      body: s.body.trim(),
      version_id: verId,
      suggestion: {
        type: s.type,
        observable_id: s.obs,
        ...(s.type === "tie_observable" && s.field ? { field_key: s.field } : {}),
      },
    }),
  };
}

/** The dialog's own state, starting from the preselected report, detail and kind of suggestion. */
function useSuggestState({ versionId, observableId, initialType }: SuggestFormOptions) {
  const [ver, setVer] = useState(versionId || "");
  const [type, setType] = useState<SuggestType>(initialType || "tie_observable");
  const [obs, setObs] = useState(observableId || "");
  const [field, setField] = useState("");
  const [filter, setFilter] = useState("");
  const [body, setBody] = useState("");
  return { ver, setVer, type, setType, obs, setObs, field, setField, filter, setFilter, body, setBody };
}

/** A suggestion names a report and a detail; one removing a detail needs a detail on the report. */
function isComplete(verId: string, obs: string, type: SuggestType, onReport: ReadonlySet<string>): boolean {
  return !!verId && !!obs && (type === "tie_observable" || onReport.has(obs));
}

/** A report of the investigation that has reached Management (it has a version). */
type ReachedReport = ManagementInvestigation["ttp_reports"][number] & { version_id: string };

/** The investigation's reports that have reached Management. */
function reportsWithVersions(live: ManagementInvestigation | undefined): ReachedReport[] {
  return (live?.ttp_reports ?? []).flatMap((r) => (r.version_id ? [{ ...r, version_id: r.version_id }] : []));
}

/** Details one could add (the investigation's) or remove (the report's), narrowed by `filter`. */
function observableChoices(
  type: SuggestType,
  live: ManagementInvestigation | undefined,
  snap: TTPSnapshot | undefined,
  filter: string,
): ObservableChoice[] {
  const all =
    type === "tie_observable"
      ? (live?.observables ?? []).map((o) => ({ id: o.id, type: o.type, subtype: o.subtype, value: o.value }))
      : [
          ...new Map(
            (snap?.observables ?? []).map((o) => [
              o.observable_id,
              { id: o.observable_id, type: o.type, subtype: o.subtype, value: o.value },
            ]),
          ).values(),
        ];
  const f = filter.trim().toLowerCase();
  return f
    ? all.filter((o) => o.value.toLowerCase().includes(f) || obsLabel(o.type, o.subtype).toLowerCase().includes(f))
    : all;
}

/** The report's observable fields that accept the chosen detail's type (all of them when none is chosen). */
function fieldsFor(snap: TTPSnapshot | undefined, selected: { type: string } | undefined): FormField[] {
  return (snap?.fields ?? []).filter(
    (f) => f.kind === "observable" && (!selected || !f.types?.length || f.types.includes(selected.type)),
  );
}

/** The reports to choose from: the preselected one first when it is not among the investigation's. */
function versionOptionsFor(
  versionId: string | undefined,
  reports: ReachedReport[],
  version: VersionDetail | undefined,
): ReportOption[] {
  const reportLabel = (key: string, attack: string | null): string => `${key}${attack ? ` (${attack})` : ""}`;
  const preselected =
    versionId && !reports.some((r) => r.version_id === versionId)
      ? [
          {
            version_id: versionId,
            label: version?.id === versionId ? `${version.key} (version ${version.number})` : "This report",
          },
        ]
      : [];
  return [
    ...preselected,
    ...reports.map((r) => ({ version_id: r.version_id, label: reportLabel(r.key, r.attack_id) })),
  ];
}
