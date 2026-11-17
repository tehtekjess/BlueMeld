import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { Field } from "@shared/ui/Field";
import { QuestionsEditor } from "./QuestionsEditor";

describe("Intel return questions", () => {
  it("is named by its field's label (regression: the label was not tied to the list)", () => {
    render(
      <Field label="Questions">
        <QuestionsEditor value={["Which host beaconed first?"]} onChange={() => undefined} />
      </Field>,
    );

    const list = screen.getByLabelText("Questions");

    expect(within(list).getByDisplayValue("Which host beaconed first?")).toBeInTheDocument();
  });
});
