import { describe, expect, it } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { mockApi, nth, renderPage, reply } from "../test/render";
import { Libraries } from "./Libraries";
import canned from "../test/fixtures/api/intel-canned-questions.json";
import questionBank from "../test/fixtures/api/intel-question-bank.json";
import meIntelLead from "../test/fixtures/api/me-intel-lead.json";
import type { Me } from "@shared/types";

const me = meIntelLead as unknown as Me;

describe("Intel libraries", () => {
  it("Add with a filter typed shows the new row and focuses it (defect 36)", async () => {
    mockApi({ "GET /ttp-templates": [], "GET /intel/canned-questions": canned });
    const { container } = renderPage(<Libraries />, { me, path: "/libraries" });
    fireEvent.click(await screen.findByRole("tab", { name: "Canned questions" }));
    const filter = await screen.findByPlaceholderText("Filter");
    fireEvent.change(filter, { target: { value: "no question says this" } });
    expect(container.querySelectorAll(".lib-table tbody tr")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    expect(filter).toHaveValue("");
    const rows = container.querySelectorAll(".lib-table tbody tr");
    expect(rows).toHaveLength(canned.length + 1);
    const box = nth([...rows], -1).querySelector("textarea")!;
    expect(box).toHaveValue("");
    expect(box).toHaveFocus();
  });

  it("focuses the first text box of a new question-bank row, not its checkbox", async () => {
    mockApi({ "GET /ttp-templates": [], "GET /intel/question-bank": questionBank });
    const { container } = renderPage(<Libraries />, { me, path: "/libraries" });
    fireEvent.click(await screen.findByRole("tab", { name: "Question bank" }));
    fireEvent.click(await screen.findByRole("button", { name: "Add" }));
    const rows = container.querySelectorAll(".lib-table tbody tr");
    expect(rows[rows.length - 1]?.querySelector("input:not([type=checkbox])")).toHaveFocus();
  });

  it("shows a load error instead of 'Empty' when a library fails to load (defect 53)", async () => {
    mockApi({ "GET /ttp-templates": [], "GET /intel/canned-questions": reply(500, { detail: "Server error" }) });
    renderPage(<Libraries />, { me, path: "/libraries" });
    fireEvent.click(await screen.findByRole("tab", { name: "Canned questions" }));
    expect(await screen.findByTestId("load-error")).toHaveTextContent("Could not load this library");
    expect(screen.queryByText("Empty")).not.toBeInTheDocument();
  });
});
