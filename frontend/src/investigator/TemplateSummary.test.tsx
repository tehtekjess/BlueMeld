import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { ResolvedTemplate, TemplateField } from "@shared/types";
import { nth } from "../test/render";
import resolved from "../test/fixtures/api/intel-ttp-template-resolved.json";
import { TemplateSummary } from "./TemplateSummary";

const tpl = resolved as ResolvedTemplate;
const field = (key: string): TemplateField => tpl.fields.find((f) => f.key === key)!;
const show = (over: Partial<ResolvedTemplate> = {}) => render(<TemplateSummary tpl={{ ...tpl, ...over }} />);
/** The list item that holds a field's label. */
const lineOf = (label: string) => screen.getByText(label).closest("li")!;

describe("template summary", () => {
  it.each([
    { chain: [null, "T1566", "T1566.001"], text: "Builds on the base template and T1566." },
    { chain: ["T1059", "T1059.001"], text: "Builds on the base template and T1059." },
  ])("says which templates $chain builds on", ({ chain, text }) => {
    show({ chain });

    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it.each([{ chain: [null, "T1566.001"] }, { chain: [null] }, { chain: [] }])(
    "says nothing about the chain $chain, which adds one template at most",
    ({ chain }) => {
      show({ chain });

      expect(screen.queryByText(/Builds on/)).not.toBeInTheDocument();
    },
  );

  it("groups a one-of field set under 'At least one of'", () => {
    show();

    const groups = screen.getAllByText("At least one of:").map((g) => g.closest("li")!);
    expect(groups).toHaveLength(2);
    expect(within(nth(groups, 0)).getByText(field("attachment_name").label)).toBeInTheDocument();
    expect(within(nth(groups, 0)).getByText(field("attachment_hash").label)).toBeInTheDocument();
  });

  it("describes each field and shows its help", () => {
    show();

    const target = lineOf(field("target").label);
    expect(target).toHaveTextContent("· System: where it landed");
    expect(target).toHaveTextContent("Where it landed.");
  });

  it("lists the recommended fields apart from the required ones", () => {
    show();

    const recommended = screen.getByText("Recommended").parentElement!;
    expect(within(recommended).getByText(field("subject").label)).toBeInTheDocument();
    expect(within(recommended).queryByText(field("sender").label)).not.toBeInTheDocument();
  });

  it("has no recommended section when every field is required", () => {
    show({ fields: tpl.fields.filter((f) => f.requirement === "required") });

    expect(screen.queryByText("Recommended")).not.toBeInTheDocument();
    expect(screen.getByText(field("sender").label)).toBeInTheDocument();
  });

  it("shows an empty required list when the template requires nothing", () => {
    show({ fields: [field("subject")] });

    expect(screen.getByText("Required").nextElementSibling).toBeEmptyDOMElement();
    expect(screen.getByText(field("subject").label)).toBeInTheDocument();
  });
});
