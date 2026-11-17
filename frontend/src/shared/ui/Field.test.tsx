import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AutoTextarea } from "./AutoTextarea";
import { Field } from "./Field";
import { Seg } from "./Seg";

/** A component of its own: the Field can't pass it an id. */
function Picker() {
  return <input placeholder="Search" />;
}

describe("Field: the label names the control", () => {
  it.each([
    ["an input", <input key="c" />],
    ["a select", <select key="c" />],
    ["a textarea", <textarea key="c" />],
    ["an AutoTextarea", <AutoTextarea key="c" />],
  ])("ties the label to %s (regression: form fields had no accessible name)", (_what, control) => {
    render(<Field label="Name">{control}</Field>);

    expect(screen.getByLabelText("Name")).toBe(document.querySelector(".field > :not(label)"));
  });

  it("keeps the control's own id", () => {
    render(
      <Field label="Name">
        <input id="org-name" />
      </Field>,
    );

    expect(screen.getByLabelText("Name")).toHaveAttribute("id", "org-name");
  });

  it("uses htmlFor when the caller wires the label", () => {
    render(
      <Field label="Final actor" htmlFor="actor">
        <div>
          <select id="actor" />
        </div>
      </Field>,
    );

    expect(screen.getByLabelText("Final actor")).toBe(document.getElementById("actor"));
  });

  it("gives each field its own id", () => {
    render(
      <>
        <Field label="First">
          <input />
        </Field>
        <Field label="Second">
          <input />
        </Field>
      </>,
    );

    expect(screen.getByLabelText("First")).not.toBe(screen.getByLabelText("Second"));
  });

  it("focuses the control when the label is clicked", async () => {
    render(
      <Field label="Name">
        <input />
      </Field>,
    );

    await userEvent.click(screen.getByText("Name"));

    expect(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
  });

  it("names a segmented control's group", () => {
    render(
      <Field label="Urgency">
        <Seg value="normal" onChange={() => undefined} options={[{ value: "normal", label: "Normal" }]} />
      </Field>,
    );

    expect(screen.getByRole("tablist", { name: "Urgency" })).toBeInTheDocument();
  });

  it.each([
    ["several controls", [<input key="a" />, <input key="b" />]],
    ["a component of its own", <Picker key="p" />],
  ])("leaves the label untied around %s rather than naming the wrong control", (_what, children) => {
    render(<Field label="Identifiers">{children}</Field>);

    expect(screen.getByText("Identifiers")).not.toHaveAttribute("for");
    expect(screen.queryByLabelText("Identifiers")).not.toBeInTheDocument();
  });
});

describe("Field: an action beside the label", () => {
  it("keeps the action out of the label, so neither names nor clicks the other", async () => {
    let asked = 0;
    render(
      <Field
        label="Draft for Management"
        action={
          <button type="button" onClick={() => (asked += 1)}>
            Draft it with the coach
          </button>
        }
      >
        <textarea />
      </Field>,
    );

    await userEvent.click(screen.getByText("Draft for Management"));

    expect(asked).toBe(0);
    expect(screen.getByRole("textbox", { name: "Draft for Management" })).toHaveFocus();
    expect(screen.getByRole("button", { name: "Draft it with the coach" })).toBeInTheDocument();
  });
});
