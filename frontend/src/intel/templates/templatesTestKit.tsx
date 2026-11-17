// Test helpers for the TTP template editor: the recorded levels and their resolutions, the routes
// the editor uses, the Libraries page it opens on, and queries for one field's card.
import { fireEvent, screen, within } from "@testing-library/react";
import { mockApi, renderPage, type ApiCall } from "../../test/render";
import meIntelLead from "../../test/fixtures/api/me-intel-lead.json";
import resolvedSample from "../../test/fixtures/api/intel-ttp-template-resolved.json";
import techniquesSample from "../../test/fixtures/api/techniques.json";
import templatesSample from "../../test/fixtures/api/intel-ttp-templates.json";
import type { Me, ResolvedTemplate, TemplateField, Technique } from "@shared/types";
import { Libraries } from "../Libraries";
import type { RawField, TemplateRow } from "./fields";

export const lead = meIntelLead as unknown as Me;
export const templates = templatesSample as unknown as TemplateRow[];
export const techniques = techniquesSample as unknown as Technique[];

/** The stored level of `attackId` (null: the base template). */
export function level(attackId: string | null): TemplateRow {
  const row = templates.find((r) => r.attack_id === attackId);
  if (!row) throw new Error(`The recorded templates have no level ${attackId ?? "base"}`);
  return row;
}

export const base = level(null);
/** A top-level technique override, and a sub-technique that inherits from it. */
export const phishing = level("T1566");
export const attachment = level("T1566.001");

/** The recorded resolution of the sub-technique (base → T1566 → T1566.001). */
const resolvedAttachment = resolvedSample as unknown as ResolvedTemplate;
const ownKeys = new Set(attachment.fields.map((f) => f.key));
/** T1566 resolved: the sub-technique's resolution without the sub-technique's own fields. */
export const resolvedPhishing: ResolvedTemplate = {
  ...resolvedAttachment,
  attack_id: "T1566",
  chain: [null, "T1566"],
  fields: resolvedAttachment.fields.filter((f) => !ownKeys.has(f.key)),
};
/** The base resolved: its stored fields, which set every attribute. */
export const resolvedBase: ResolvedTemplate = {
  ...resolvedAttachment,
  attack_id: "",
  chain: [null],
  tactics: [],
  fields: base.fields as TemplateField[],
};
const resolutions: Readonly<Record<string, ResolvedTemplate>> = {
  base: resolvedBase,
  T1566: resolvedPhishing,
  "T1566.001": resolvedAttachment,
};

/** GET /ttp-templates/resolve: the recorded resolutions; a technique with no level of its own
 * resolves to the base template. */
function resolve(call: ApiCall): ResolvedTemplate {
  const id = call.query.get("attack_id");
  return resolutions[id ?? "base"] ?? { ...resolvedBase, attack_id: id ?? "", chain: [null, id] };
}

/** PUT /intel/ttp-templates/{id}: the server stores and returns the fields it was sent. */
function save(call: ApiCall, params: Record<string, string>) {
  return { attack_id: params.id === "base" ? null : params.id, fields: (call.body as { fields: RawField[] }).fields };
}

/** The routes the template editor uses, answered with the recorded samples; `over` replaces or adds. */
export function templateRoutes(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    "GET /ttp-templates": templates,
    "GET /ttp-templates/resolve": resolve,
    "PUT /intel/ttp-templates/:id": save,
    "DELETE /intel/ttp-templates/:id": {},
    "GET /techniques": techniques,
    ...over,
  };
}

/** Render the Libraries page, which opens on the template editor. */
export function renderTemplates(me: Me = lead): ReturnType<typeof renderPage> {
  return renderPage(<Libraries />, { me, path: "/libraries" });
}

/** Open the editor with the template routes (`over` replaces or adds) and wait for the base template. */
export async function openEditor(over: Record<string, unknown> = {}): Promise<ReturnType<typeof mockApi>> {
  const api = mockApi(templateRoutes(over));
  renderTemplates();
  await screen.findByRole("heading", { name: "Base template" });
  return api;
}

/** Pick a stored level in the list by its ATT&CK id. */
export function selectLevel(attackId: string): void {
  const escaped = attackId.replace(".", "\\.");
  fireEvent.click(within(screen.getByRole("complementary")).getByRole("button", { name: new RegExp(`^${escaped} `) }));
}

/** The card of the field whose key is `key`. */
export function card(key: string): HTMLElement {
  const box = screen.getAllByRole("textbox", { name: "Field key" }).find((b) => (b as HTMLInputElement).value === key);
  const found = box?.closest<HTMLElement>(".tpl-field");
  if (!found) throw new Error(`No field card with the key "${key}"`);
  return found;
}

/** The control of attribute `label` in an open card, and its inherit / set / clear menu. */
export function attr(cardEl: HTMLElement, label: string): { mode: HTMLElement; row: HTMLElement } {
  const mode = within(cardEl).getByRole("combobox", { name: `${label}: inherit, set, or clear` });
  const row = mode.closest<HTMLElement>(".tpl-attr");
  if (!row) throw new Error(`The attribute "${label}" has no row`);
  return { mode, row };
}

/** The level's Save button (it reads "Saved" while nothing has changed). */
export const saveButton = (): HTMLElement => screen.getByRole("button", { name: /^Save(d)?$/ });
