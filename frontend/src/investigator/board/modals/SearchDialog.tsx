// "Search details": the time span a query card's search covered, and a link to the search, set by the card's author.
import { useState, type ReactElement } from "react";
import { api, errorText } from "@shared/api";
import { metaString } from "@shared/board/cardMeta";
import { toast } from "@shared/toast";
import type { Card } from "@shared/types";
import { Button } from "@shared/ui/Button";
import { Modal } from "@shared/ui/Modal";
import { useSubmit } from "@shared/ui/useSubmit";
import { SearchLinkField } from "../forms/SearchLinkField";
import { spanBackwards, spanBody, spanInput } from "../forms/span";
import { SpanField } from "../forms/SpanField";
import { Failure } from "./Failure";

export interface SearchDialogProps {
  /** The query card. */
  card: Card;
  onClose: () => void;
  /** Refetch the board once the details are saved. */
  onSaved: () => void;
}

/** Set or change a query card's span and link; emptied fields clear them. A failure keeps what was typed, and
 * says why. */
export function SearchDialog({ card, onClose, onSaved }: SearchDialogProps): ReactElement {
  const [span, setSpan] = useState(() =>
    spanInput(metaString(card.meta, "span_from"), metaString(card.meta, "span_to")),
  );
  const [link, setLink] = useState(() => metaString(card.meta, "link") ?? "");
  const [failure, setFailure] = useState<string | null>(null);
  const ready = !spanBackwards(span);
  const save = useSubmit(
    async () => {
      setFailure(null);
      await api.patch(`/cards/${card.id}`, { search: { ...spanBody(span), link: link.trim() } });
      toast("Search details saved");
      onSaved();
      onClose();
    },
    { ready, onError: (e) => setFailure(`Not saved: ${errorText(e)}`) },
  );
  const footer = (
    <>
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" busy={save.busy} disabled={!ready} onClick={() => void save.submit()}>
        Save
      </Button>
    </>
  );
  return (
    <Modal title="Search details" onClose={onClose} footer={footer}>
      <p className="muted small">When the query searched, and where to open it again.</p>
      <SpanField value={span} onChange={setSpan} />
      <SearchLinkField value={link} onChange={setLink} />
      <Failure text={failure} />
    </Modal>
  );
}
