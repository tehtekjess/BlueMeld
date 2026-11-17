import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DEFAULT_LABELS, makeMe, renderPage } from "../../test/render";
import { glossary } from "../glossary";
import { Modal } from "./Modal";
import { Term } from "./Term";
import { TIP_CLOSE_DELAY_MS, TIP_OPEN_DELAY_MS } from "./useTermTip";

const words = glossary(DEFAULT_LABELS);
const term = (name = "Observable") => screen.getByRole("button", { name });
const tooltip = () => screen.queryByRole("tooltip");

function renderTerm(ui = <Term id="observable" />) {
  const user = userEvent.setup();
  return { user, ...renderPage(ui) };
}

describe("Term: a word the glossary explains", () => {
  it("is a button named by its words, closed at first", () => {
    renderTerm(<Term id="observable">observables</Term>);

    expect(term("observables")).toHaveClass("term");
    expect(term("observables")).not.toHaveAttribute("aria-describedby");
    expect(tooltip()).not.toBeInTheDocument();
  });

  it("shows the entry's own term when it has no words of its own", () => {
    renderTerm();

    expect(term()).toHaveTextContent("Observable");
  });

  it("takes an accessible name when its content isn't words", () => {
    renderTerm(
      <Term id="completeness" label="Required 3/5">
        <span>60%</span>
      </Term>,
    );

    expect(term("Required 3/5")).toBeInTheDocument();
  });
});

/** The mouse moving onto `el` (from `from`, or from outside the page): React's pointer enter and leave come
 * from pointerover and pointerout, and user-event's own waits hang on a fake clock. */
function mouseOver(el: Element, from: Element | null = null): void {
  if (from) fireEvent(from, mouseEvent("pointerout", el));
  fireEvent(el, mouseEvent("pointerover", from));
}

/** The mouse leaving `el` for the page outside it. */
function mouseOut(el: Element): void {
  fireEvent(el, mouseEvent("pointerout", document.body));
}

function mouseEvent(type: string, relatedTarget: Element | null): Event {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, relatedTarget });
  Object.defineProperty(e, "pointerType", { value: "mouse" }); // jsdom has no PointerEvent
  return e;
}

const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

describe("Term: hover", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("opens once the mouse has rested on it for the delay, not before", async () => {
    renderPage(<Term id="observable" />);

    mouseOver(term());
    await wait(TIP_OPEN_DELAY_MS - 1);
    expect(tooltip()).not.toBeInTheDocument();
    await wait(1);

    expect(tooltip()).toHaveTextContent(words.observable.short);
  });

  it("describes the term with the plain meaning and the longer explanation", async () => {
    renderPage(<Term id="observable" />);

    mouseOver(term());
    await wait(TIP_OPEN_DELAY_MS);
    const tip = screen.getByRole("tooltip");

    expect(term()).toHaveAttribute("aria-describedby", tip.id);
    expect(tip).toHaveTextContent(words.observable.term);
    expect(tip).toHaveTextContent(words.observable.long);
  });

  it("never opens when the mouse leaves before the delay", async () => {
    renderPage(<Term id="observable" />);

    mouseOver(term());
    await wait(TIP_OPEN_DELAY_MS - 1);
    mouseOut(term());
    await wait(TIP_OPEN_DELAY_MS);

    expect(tooltip()).not.toBeInTheDocument();
  });

  it("closes when the mouse leaves", async () => {
    renderPage(<Term id="observable" />);
    mouseOver(term());
    await wait(TIP_OPEN_DELAY_MS);

    mouseOut(term());
    await wait(TIP_CLOSE_DELAY_MS);

    expect(tooltip()).not.toBeInTheDocument();
    expect(term()).not.toHaveAttribute("aria-describedby");
  });

  it("stays open while the mouse moves onto the tooltip", async () => {
    renderPage(<Term id="observable" />);
    mouseOver(term());
    await wait(TIP_OPEN_DELAY_MS);

    mouseOver(screen.getByRole("tooltip"), term());
    await wait(TIP_CLOSE_DELAY_MS);

    expect(tooltip()).toBeInTheDocument();
  });
});

describe("Term: click", () => {
  it("opens at once on a mouse click, and a second click keeps it open", async () => {
    const { user } = renderTerm();

    await user.click(term());
    expect(tooltip()).toBeInTheDocument();
    await user.click(term());

    expect(tooltip()).toBeInTheDocument();
  });
});

describe("Term: keyboard", () => {
  it("opens at once when it takes the focus, and closes when it loses it", async () => {
    const { user } = renderTerm(
      <>
        <Term id="event" />
        <button type="button">Next</button>
      </>,
    );

    await user.tab();
    expect(tooltip()).toHaveTextContent(words.event.short);
    await user.tab();

    expect(tooltip()).not.toBeInTheDocument();
  });

  it("toggles with Enter", async () => {
    const { user } = renderTerm();
    await user.tab();

    await user.keyboard("{Enter}");
    expect(tooltip()).not.toBeInTheDocument();
    await user.keyboard("{Enter}");

    expect(tooltip()).toBeInTheDocument();
  });

  it("closes on Escape", async () => {
    const { user } = renderTerm();
    await user.tab();

    await user.keyboard("{Escape}");

    expect(tooltip()).not.toBeInTheDocument();
  });

  it("takes Escape before the dialog it sits in, which the next Escape closes", async () => {
    const onClose = vi.fn();
    const { user } = renderTerm(
      <Modal title="Help" onClose={onClose}>
        <Term id="gap" />
      </Modal>,
    );
    act(() => term("Gap").focus());
    expect(tooltip()).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(tooltip()).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("Term: touch", () => {
  it("toggles on a tap", async () => {
    const { user } = renderTerm();

    await user.pointer({ keys: "[TouchA]", target: term() });
    expect(tooltip()).toHaveTextContent(words.observable.short);
    await user.pointer({ keys: "[TouchA]", target: term() });

    expect(tooltip()).not.toBeInTheDocument();
  });

  it("closes on a tap elsewhere", async () => {
    const { user } = renderTerm(
      <>
        <Term id="observable" />
        <p>Elsewhere</p>
      </>,
    );
    await user.pointer({ keys: "[TouchA]", target: term() });
    expect(tooltip()).toBeInTheDocument();

    await user.pointer({ keys: "[TouchA]", target: screen.getByText("Elsewhere") });

    expect(tooltip()).not.toBeInTheDocument();
  });
});

describe("Term: the organization's labels", () => {
  it("names the cells and writes the meaning in the organization's labels", async () => {
    const labels = { ...DEFAULT_LABELS, intel_cell: "Fusion cell" };
    const user = userEvent.setup();
    renderPage(
      <>
        <Term id="intel_cell" />
        <Term id="ioc_candidate" />
      </>,
      { me: makeMe({ org: { labels } }) },
    );

    expect(term("Fusion cell")).toBeInTheDocument();
    await user.click(term("IOC candidate"));

    expect(tooltip()).toHaveTextContent("waiting for the Fusion cell to confirm it");
  });

  it("uses the default labels outside the signed-in user's provider", async () => {
    const user = userEvent.setup();
    render(<Term id="gold" />);

    await user.click(term("Gold team"));

    expect(tooltip()).toHaveTextContent(glossary({}).gold.short);
  });
});
