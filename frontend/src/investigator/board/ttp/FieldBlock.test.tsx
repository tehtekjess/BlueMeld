import { describe, expect, it } from "vitest";
import { fireEvent, waitFor, within } from "@testing-library/react";
import type { FormField, TTPReport } from "@shared/types";
import { held } from "../../../test/held";
import { draft, drawerOf, openDrawer, recordedTtp } from "./ttpTestKit";

const choiceField = recordedTtp.fields.find((f) => f.kind === "enum")!;
const bytes: FormField = {
  key: "bytes",
  kind: "number",
  label: "Bytes sent",
  requirement: "recommended",
  satisfied: false,
  count: 0,
};

/** The template values sent for report `t`, one per PATCH. */
function sent(api: ReturnType<typeof openDrawer>["api"], t: TTPReport): unknown[] {
  return api.called(`PATCH /ttp-reports/${t.id}`).map((c) => (c.body as { template_values: unknown }).template_values);
}

describe("TTP form: quick changes to template fields", () => {
  it("sends choices one at a time, the last choice last (regression: they could land out of order)", async () => {
    const t = draft({ template_values: { [choiceField.key]: null } });
    const patch = held(t);
    const { api } = openDrawer(t, { "PATCH /ttp-reports/:id": patch.handler });
    const select = within(await drawerOf(t)).getByRole("combobox", { name: choiceField.label });
    const [one, two] = choiceField.options ?? [];

    fireEvent.change(select, { target: { value: one } });
    fireEvent.change(select, { target: { value: "" } });
    fireEvent.change(select, { target: { value: two } });

    await waitFor(() => expect(sent(api, t)).toEqual([{ [choiceField.key]: one }]));
    expect(select).toHaveValue(two);
    patch.release(0);
    await waitFor(() => expect(sent(api, t)).toEqual([{ [choiceField.key]: one }, { [choiceField.key]: two }]));
    patch.release(1);
  });

  it("sends numbers one at a time, the last one last (regression: they could land out of order)", async () => {
    const t = draft({ fields: [...recordedTtp.fields, bytes] });
    const patch = held(t);
    const { api } = openDrawer(t, { "PATCH /ttp-reports/:id": patch.handler });
    const box = within(await drawerOf(t)).getByRole("spinbutton", { name: "Bytes sent" });

    fireEvent.change(box, { target: { value: "412" } });
    fireEvent.blur(box);
    fireEvent.change(box, { target: { value: "500" } });
    fireEvent.blur(box);

    await waitFor(() => expect(sent(api, t)).toEqual([{ bytes: "412" }]));
    patch.release(0);
    await waitFor(() => expect(sent(api, t)).toEqual([{ bytes: "412" }, { bytes: "500" }]));
    patch.release(1);
  });
});
