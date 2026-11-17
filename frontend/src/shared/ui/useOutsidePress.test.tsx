import { useRef, useState, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useOutsidePress, type OutsidePressOptions, type PressArea } from "./useOutsidePress";

interface HarnessProps {
  onPress: () => void;
  options?: OutsidePressOptions;
  /** The popover is on the page. */
  shown?: boolean;
  /** The trigger, an element the caller holds, counts as inside too. */
  withTrigger?: boolean;
}

/** A trigger, a popover and some page outside them. */
function Harness({ onPress, options, shown = true, withTrigger = false }: HarnessProps): ReactElement {
  const popover = useRef<HTMLDivElement | null>(null);
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const areas: PressArea[] = withTrigger && trigger ? [popover, trigger] : [popover];
  useOutsidePress(areas, onPress, options);
  return (
    <>
      <button type="button" ref={setTrigger}>
        Trigger
      </button>
      {shown && <div ref={popover}>Popover</div>}
      <p>Page</p>
    </>
  );
}

describe("useOutsidePress", () => {
  it("calls back for a press outside the popover", () => {
    const onPress = vi.fn();
    render(<Harness onPress={onPress} />);

    fireEvent.mouseDown(screen.getByText("Page"));

    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("ignores a press inside the popover", () => {
    const onPress = vi.fn();
    render(<Harness onPress={onPress} />);

    fireEvent.mouseDown(screen.getByText("Popover"));

    expect(onPress).not.toHaveBeenCalled();
  });

  it("counts an element the caller holds as inside, such as the trigger", () => {
    const onPress = vi.fn();
    render(<Harness onPress={onPress} withTrigger />);

    fireEvent.mouseDown(screen.getByRole("button", { name: "Trigger" }));

    expect(onPress).not.toHaveBeenCalled();
  });

  it("listens only while active", () => {
    const onPress = vi.fn();
    render(<Harness onPress={onPress} options={{ active: false }} />);

    fireEvent.mouseDown(screen.getByText("Page"));

    expect(onPress).not.toHaveBeenCalled();
  });

  it("does nothing while none of its areas is on the page", () => {
    const onPress = vi.fn();
    render(<Harness onPress={onPress} shown={false} />);

    fireEvent.mouseDown(screen.getByText("Page"));

    expect(onPress).not.toHaveBeenCalled();
  });

  it.each([
    ["pointerdown", fireEvent.pointerDown],
    ["mousedown", fireEvent.mouseDown],
  ] as const)("hears a %s when told to listen for it", (event, press) => {
    const onPress = vi.fn();
    render(<Harness onPress={onPress} options={{ event }} />);

    press(screen.getByText("Page"));

    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("hears no mousedown while it listens for pointerdown", () => {
    const onPress = vi.fn();
    render(<Harness onPress={onPress} options={{ event: "pointerdown" }} />);

    fireEvent.mouseDown(screen.getByText("Page"));

    expect(onPress).not.toHaveBeenCalled();
  });

  it("calls the latest callback after a render passes a new one", () => {
    const first = vi.fn();
    const latest = vi.fn();
    const { rerender } = render(<Harness onPress={first} />);
    rerender(<Harness onPress={latest} />);

    fireEvent.mouseDown(screen.getByText("Page"));

    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledTimes(1);
  });
});
