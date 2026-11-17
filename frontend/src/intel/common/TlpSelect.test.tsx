import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Field } from "@shared/ui/Field";
import { TlpSelect } from "./TlpSelect";

const ignore = (): void => undefined;

describe("TLP picker", () => {
  it("is named by its field's label (regression: the label was not tied to the picker)", () => {
    render(
      <Field label="TLP marking">
        <TlpSelect value="AMBER" onChange={ignore} />
      </Field>,
    );

    const picker = screen.getByLabelText("TLP marking");

    expect(picker).toHaveValue("AMBER");
    expect(picker).toHaveAccessibleName("TLP marking");
  });

  it("names itself TLP outside a field", () => {
    render(<TlpSelect value="RED" onChange={ignore} />);

    expect(screen.getByRole("combobox", { name: "TLP" })).toHaveValue("RED");
  });
});
