import { describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { mockApi, reply } from "../../../test/render";
import { me, renderInBoard } from "../boardTestKit";
import { boardLoaded, card, cardEl, giveLayout, inv, mockBoard, openBoard } from "../page/pageTestKit";
import { SearchDialog } from "./SearchDialog";

const LINK = "https://splunk.example/en-US/app/search/search?sid=1";
const query = card({
  id: "crd_query",
  kind: "query",
  body: "index=proxy dest=198.51.100.140",
  author_id: me.user.id,
  meta: { platform: "Splunk", span_from: "2026-10-01T09:00:00Z", link: LINK },
});

function renderDialog(c = query) {
  const props = { onClose: vi.fn(), onSaved: vi.fn() };
  renderInBoard(<SearchDialog card={c} {...props} />);
  return props;
}

describe("Search details", () => {
  it("shows the query's span and link, and saves the changes in UTC", async () => {
    const api = mockApi({ "PATCH /cards/:id": query });
    const { onClose, onSaved } = renderDialog();
    expect(screen.getByLabelText("Searched from, in UTC (optional)")).toHaveValue("2026-10-01T09:00");
    expect(screen.getByLabelText("Link to the search (optional)")).toHaveValue(LINK);

    await userEvent.type(screen.getByLabelText("Searched to, in UTC (optional)"), "2026-10-01T11:30");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSaved).toHaveBeenCalled();
    expect(api.called(`PATCH /cards/${query.id}`).map((c) => c.body)).toEqual([
      { search: { span_from: "2026-10-01T09:00:00Z", span_to: "2026-10-01T11:30:00Z", link: LINK } },
    ]);
  });

  it("clears what is emptied", async () => {
    const api = mockApi({ "PATCH /cards/:id": query });
    renderDialog();

    await userEvent.clear(screen.getByLabelText("Searched from, in UTC (optional)"));
    await userEvent.clear(screen.getByLabelText("Link to the search (optional)"));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(api.called(`PATCH /cards/${query.id}`).map((c) => c.body)).toEqual([
        { search: { span_from: null, span_to: null, link: "" } },
      ]),
    );
  });

  it("won't save a span that ends before it starts", async () => {
    mockApi({});
    renderDialog();

    await userEvent.type(screen.getByLabelText("Searched to, in UTC (optional)"), "2026-10-01T08:59");

    expect(screen.getByRole("alert")).toHaveTextContent("The time span ends before it starts.");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("stays open and says why when the server refuses the link", async () => {
    const refusal = "The link to the search must be an http or https address";
    mockApi({ "PATCH /cards/:id": reply(422, { detail: refusal }) });
    const { onClose } = renderDialog();
    const link = screen.getByLabelText("Link to the search (optional)");
    await userEvent.clear(link);
    await userEvent.type(link, "ftp://files.example/x");

    await userEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(`Not saved: ${refusal}`);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Search details on the board", () => {
  /** Open the card's menu on the board. */
  async function openMenu(c: ReturnType<typeof card>): Promise<void> {
    giveLayout();
    mockBoard({ cards: [c] });
    openBoard();
    await boardLoaded(inv.title);
    fireEvent.click(within(cardEl(c.id)).getByRole("button", { name: "More" }));
  }

  it("opens from the menu of a query card its author wrote", async () => {
    await openMenu(query);

    fireEvent.click(screen.getByRole("button", { name: /Search details/ }));

    expect(await screen.findByRole("dialog", { name: "Search details" })).toBeInTheDocument();
  });

  it.each([
    ["someone else's query", { ...query, author_id: "usr_someone_else" }],
    ["a note", { ...query, kind: "note" as const }],
  ])("isn't offered on %s", async (_case, c) => {
    await openMenu(c);

    expect(screen.getByRole("button", { name: /Delete card/ })).toBeInTheDocument(); // the menu is open
    expect(screen.queryByRole("button", { name: /Search details/ })).not.toBeInTheDocument();
  });
});
