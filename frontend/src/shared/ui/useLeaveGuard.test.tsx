import { useState } from "react";
import { describe, expect, it } from "vitest";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BrowserRouter, Link, MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { useLeaveGuard } from "./useLeaveGuard";

/** A page with a box: what is typed in it is guarded. */
function Page() {
  const [text, setText] = useState("");
  const [closed, setClosed] = useState(0);
  const navigate = useNavigate();
  const { leave, asking } = useLeaveGuard(text !== "");
  return (
    <>
      <input aria-label="Text" value={text} onChange={(e) => setText(e.target.value)} />
      <Link to="/other">Other page</Link>
      <Link to="?tab=two">Other tab</Link>
      <Link to="#part">Other part</Link>
      <button onClick={() => void navigate("/other", { replace: true })}>Pick a team</button>
      <button onClick={() => leave(() => setClosed(closed + 1))}>Close</button>
      <p>Closed {closed} times</p>
      {asking}
    </>
  );
}

const PAGES = (
  <Routes>
    <Route path="/first" element={<Link to="/page">To the page</Link>} />
    <Route path="/page" element={<Page />} />
    <Route path="/other" element={<p>The other page</p>} />
  </Routes>
);

function openPage(): void {
  render(<MemoryRouter initialEntries={["/page"]}>{PAGES}</MemoryRouter>);
}

const type = (text: string): Promise<void> => userEvent.type(screen.getByRole("textbox"), text);
const press = (name: string): Promise<void> => userEvent.click(screen.getByRole("button", { name }));
const follow = (name: string): Promise<void> => userEvent.click(screen.getByRole("link", { name }));
const asked = (): HTMLElement | null => screen.queryByRole("dialog", { name: "Discard what you typed?" });
const answer = (name: string): Promise<void> => userEvent.click(within(asked()!).getByRole("button", { name }));

describe("Leaving a page with nothing typed on it", () => {
  it("goes at once", async () => {
    openPage();

    await press("Close");
    await follow("Other page");

    expect(screen.getByText("The other page")).toBeInTheDocument();
    expect(asked()).toBeNull();
  });
});

describe("Leaving a page with something typed on it", () => {
  it.each([
    ["a link", () => follow("Other page")],
    ["anything else that goes elsewhere", () => press("Pick a team")],
  ])("by %s asks first, and goes once told to", async (_, go) => {
    openPage();
    await type("Words");

    await go();
    expect(asked()).not.toBeNull();
    await answer("Keep editing");
    expect(asked()).toBeNull();
    expect(screen.getByRole("textbox")).toHaveValue("Words");
    await go();
    await answer("Discard");

    expect(screen.getByText("The other page")).toBeInTheDocument();
  });

  it("asks before it is put away, and puts it away once told to", async () => {
    openPage();
    await type("Words");

    await press("Close");
    await answer("Keep editing");
    expect(screen.getByText("Closed 0 times")).toBeInTheDocument();
    await press("Close");
    await answer("Discard");

    expect(screen.getByText("Closed 1 times")).toBeInTheDocument();
    expect(asked()).toBeNull();
  });

  it("doesn't ask when only the query or the hash changes: the page stays", async () => {
    openPage();
    await type("Words");

    await follow("Other tab");
    await follow("Other part");

    expect(asked()).toBeNull();
    expect(screen.getByRole("textbox")).toHaveValue("Words");
  });

  it("doesn't ask once it is cleared, or any more once the page is gone", async () => {
    openPage();
    await type("Words");
    await userEvent.clear(screen.getByRole("textbox"));

    await follow("Other page");

    expect(screen.getByText("The other page")).toBeInTheDocument();
  });

  it("has the browser ask before the tab closes", async () => {
    openPage();
    const closing = (): boolean => !window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(closing()).toBe(false);

    await type("Words");

    expect(closing()).toBe(true);
    await userEvent.clear(screen.getByRole("textbox"));
    expect(closing()).toBe(false);
  });
});

describe("Two things typed on one page", () => {
  it("are each guarded while they are there, whichever goes first", async () => {
    function Two() {
      const [texts, setTexts] = useState({ One: "", Two: "" });
      const one = useLeaveGuard(texts.One !== "");
      const two = useLeaveGuard(texts.Two !== "");
      return (
        <>
          {(["One", "Two"] as const).map((name) => (
            <input
              key={name}
              aria-label={name}
              value={texts[name]}
              onChange={(e) => setTexts({ ...texts, [name]: e.target.value })}
            />
          ))}
          <Link to="/other">Other page</Link>
          {one.asking}
          {two.asking}
        </>
      );
    }
    render(
      <MemoryRouter initialEntries={["/two"]}>
        <Routes>
          <Route path="/two" element={<Two />} />
          <Route path="/other" element={<p>The other page</p>} />
        </Routes>
      </MemoryRouter>,
    );
    const [one, two] = screen.getAllByRole("textbox");
    await userEvent.type(one!, "x");
    await userEvent.type(two!, "x");

    await userEvent.clear(one!);
    await follow("Other page");
    await answer("Keep editing");
    await userEvent.clear(two!);
    await follow("Other page");

    expect(screen.getByText("The other page")).toBeInTheDocument();
  });
});

describe("Going back from a page with something typed on it", () => {
  /** The page in the browser's own history, after another. */
  async function openAfterAnother(): Promise<void> {
    window.history.replaceState(null, "", "/first");
    render(<BrowserRouter>{PAGES}</BrowserRouter>);
    await follow("To the page");
  }

  const back = (): void => act(() => window.history.back());

  it("asks first, staying where it is, and goes once told to", async () => {
    await openAfterAnother();
    await type("Words");

    back();
    await waitFor(() => expect(asked()).not.toBeNull());
    await waitFor(() => expect(window.location.pathname).toBe("/page"));
    expect(screen.getByRole("textbox")).toHaveValue("Words");
    await answer("Keep editing");
    expect(screen.getByRole("textbox")).toHaveValue("Words");
    back();
    await waitFor(() => expect(asked()).not.toBeNull());
    await waitFor(() => expect(window.location.pathname).toBe("/page"));
    await answer("Discard");

    expect(await screen.findByRole("link", { name: "To the page" })).toBeInTheDocument();
    expect(window.location.pathname).toBe("/first");
  });

  it("goes at once when nothing is typed", async () => {
    await openAfterAnother();

    back();

    expect(await screen.findByRole("link", { name: "To the page" })).toBeInTheDocument();
    expect(asked()).toBeNull();
  });

  it("goes back over a change of the query without asking", async () => {
    await openAfterAnother();
    await type("Words");
    await follow("Other tab");
    expect(window.location.search).toBe("?tab=two");

    back();

    await waitFor(() => expect(window.location.search).toBe(""));
    expect(asked()).toBeNull();
    expect(screen.getByRole("textbox")).toHaveValue("Words");
  });
});
