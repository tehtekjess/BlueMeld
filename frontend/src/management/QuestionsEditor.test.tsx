import { describe, expect, it } from "vitest";
import { useState } from "react";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FeedbackDialog } from "./FeedbackDialog";
import { QuestionsEditor } from "./QuestionsEditor";

function Editor() {
  const [questions, setQuestions] = useState<string[]>([""]);
  return <QuestionsEditor value={questions} onChange={setQuestions} />;
}

describe("Management feedback questions", () => {
  it("moves focus to the new question on Enter (regression: e.currentTarget was read inside setTimeout)", async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.type(screen.getByLabelText("Question 1"), "Which host?{Enter}");
    const second = await screen.findByLabelText("Question 2");
    await waitFor(() => expect(second).toHaveFocus());
    await user.keyboard("And when?{Enter}");
    await waitFor(() => expect(screen.getByLabelText("Question 3")).toHaveFocus());
    expect(screen.getByLabelText("Question 1")).toHaveValue("Which host?");
    expect(screen.getByLabelText("Question 2")).toHaveValue("And when?");
  });

  it("is named by the feedback dialog's Questions label (regression: the label was not tied to the list)", () => {
    render(
      <FeedbackDialog
        title="Return to the team"
        intro="The team sees your feedback."
        confirmLabel="Return"
        onSubmit={() => Promise.resolve()}
        onClose={() => undefined}
      />,
    );

    const list = screen.getByLabelText("Questions");

    expect(within(list).getByLabelText("Question 1")).toBeInTheDocument();
  });

  it("inserts the new question below the one being edited", async () => {
    const user = userEvent.setup();
    render(<Editor />);
    await user.type(screen.getByLabelText("Question 1"), "First{Enter}Third");
    await user.click(screen.getByLabelText("Question 1"));
    await user.keyboard("{End}{Enter}Second");
    expect(screen.getAllByRole("textbox").map((i) => (i as HTMLInputElement).value)).toEqual([
      "First",
      "Second",
      "Third",
    ]);
  });
});
