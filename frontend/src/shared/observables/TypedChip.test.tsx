import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { renderPage } from "../../test/render";
import { TypedChip } from "./TypedChip";
import type { TypedValue } from "./TypeFinder";
import { TypeMenu } from "./TypeMenu";

/** A value as typed on a board, and the type it was guessed to be. */
const typed: TypedValue = { type: "host", subtype: "hostname", value: "WKS-FIN-07", raw: "wks-fin-07" };

function chip(o: Parameters<typeof TypedChip>[0]["o"] = typed) {
  const onRetype = vi.fn();
  renderPage(<TypedChip o={o} onRetype={onRetype} />);
  return { onRetype, pill: screen.getByRole("button", { name: new RegExp(o.value) }) };
}

/** An anchor at this place in a 1024 × 768 window. */
function anchorAt(rect: { top: number; bottom: number; left: number }) {
  const anchor = document.createElement("span");
  document.body.append(anchor);
  vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue({ ...rect, right: 0, width: 0, height: 0 } as DOMRect);
  return anchor;
}

function menu(anchor: HTMLElement) {
  const onPick = vi.fn();
  const onClose = vi.fn();
  renderPage(<TypeMenu anchor={anchor} value="10.4.3.77" onPick={onPick} onClose={onClose} />);
  return { onPick, onClose, dialog: screen.getByRole("dialog", { name: "Type of 10.4.3.77" }) };
}

describe("typed chip", () => {
  it("shows the value with its type", () => {
    const { pill } = chip();

    expect(pill).toHaveTextContent("HostnameWKS-FIN-07");
    expect(pill).not.toHaveTextContent("IOC");
  });

  it("marks a value that is an IOC", () => {
    const { pill } = chip({ ...typed, ioc: "yes" });

    expect(pill).toHaveTextContent("IOC");
  });

  it("opens the type menu on the text as typed, and closes it on a second click", () => {
    const { pill } = chip();

    fireEvent.click(pill);
    expect(screen.getByRole("dialog", { name: `Type of ${typed.raw}` })).toBeInTheDocument();
    fireEvent.click(pill);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("retypes the value from the text as typed, keeping that text", () => {
    const { pill, onRetype } = chip();
    fireEvent.click(pill);

    fireEvent.click(screen.getByRole("option", { name: /^Username/ }));

    expect(onRetype).toHaveBeenCalledWith({ type: "user", subtype: "username", value: "wks-fin-07", raw: typed.raw });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("retypes a value with no text of its own from its value", () => {
    const { pill, onRetype } = chip({ type: "ip", subtype: "ipv4", value: "10.4.3.77" });
    fireEvent.click(pill);

    fireEvent.click(screen.getByRole("option", { name: /^Hostname/ }));

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(onRetype).toHaveBeenCalledWith({ type: "host", subtype: "hostname", value: "10.4.3.77", raw: "10.4.3.77" });
  });

  it("marks the value's type as current in the menu", () => {
    const { pill } = chip();

    fireEvent.click(pill);

    expect(screen.getByRole("option", { name: /^Hostname/ })).toHaveTextContent("current");
  });
});

describe("type menu", () => {
  it("opens under its anchor, inside the window", () => {
    const { dialog } = menu(anchorAt({ top: 100, bottom: 120, left: 0 }));

    expect(dialog).toHaveStyle({ top: "126px", left: "8px" });
    expect(dialog).not.toHaveClass("up");
  });

  it("opens above its anchor when there is no room below", () => {
    const { dialog } = menu(anchorAt({ top: 700, bottom: 720, left: 900 }));

    expect(dialog).toHaveStyle({ top: "694px", left: `${window.innerWidth - 330}px` });
    expect(dialog).toHaveClass("up");
  });

  it("opens below when there is no room above either", () => {
    const { dialog } = menu(anchorAt({ top: 300, bottom: 720, left: 40 }));

    expect(dialog).toHaveStyle({ top: "726px", left: "40px" });
    expect(dialog).not.toHaveClass("up");
  });

  it("closes on a click outside it", () => {
    const { onClose } = menu(anchorAt({ top: 100, bottom: 120, left: 0 }));

    fireEvent.mouseDown(document.body);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("stays open on a click in it or on its anchor", () => {
    const anchor = anchorAt({ top: 100, bottom: 120, left: 0 });
    const { onClose } = menu(anchor);

    fireEvent.mouseDown(screen.getByRole("textbox", { name: "Find a type" }));
    fireEvent.mouseDown(anchor);

    expect(onClose).not.toHaveBeenCalled();
  });

  it("picks a type and closes", () => {
    const { onPick, onClose } = menu(anchorAt({ top: 100, bottom: 120, left: 0 }));

    fireEvent.click(screen.getByRole("option", { name: /^IPv4/ }));

    expect(onPick).toHaveBeenCalledWith({ type: "ip", subtype: "ipv4", value: "10.4.3.77" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape", () => {
    const { onPick, onClose } = menu(anchorAt({ top: 100, bottom: 120, left: 0 }));

    fireEvent.keyDown(screen.getByRole("textbox", { name: "Find a type" }), { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onPick).not.toHaveBeenCalled();
  });
});
