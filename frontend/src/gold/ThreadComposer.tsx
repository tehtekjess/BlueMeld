import { useState, type ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Send } from "lucide-react";
import { api } from "@shared/api";
import { useLabels } from "@shared/auth";
import { toast } from "@shared/toast";
import { AutoTextarea } from "@shared/ui/AutoTextarea";
import { Button } from "@shared/ui/Button";
import { useExclusiveSubmit } from "@shared/ui/useSubmit";

type Busy = "reply" | "resolve" | "close";

/** Gold's reply box on an open question: reply, reply and resolve, or resolve without replying.
 * A reply is posted to the team's board. One action at a time: Ctrl+Enter while one is in flight
 * sends nothing. */
export function ThreadComposer({ assistanceId }: { assistanceId: string }): ReactElement {
  const labels = useLabels();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [body, setBody] = useState("");
  const { running: busy, run } = useExclusiveSubmit<Busy>();

  const refresh = (): void => {
    void qc.invalidateQueries({ queryKey: ["gold"] });
  };
  const reply = async (resolve: boolean): Promise<void> => {
    if (!body.trim()) return;
    await run(resolve ? "resolve" : "reply", async () => {
      const sent = body;
      await api.post(`/gold/assistance/${assistanceId}/reply`, { body: sent.trim(), resolve });
      setBody((current) => afterPosting(current, sent));
      toast(resolve ? "Replied and resolved" : "Reply posted to the board");
      refresh();
    });
  };
  const resolveOnly = (): Promise<void> =>
    run("close", async () => {
      await api.post(`/gold/assistance/${assistanceId}/resolve`, {});
      toast("Resolved");
      refresh();
      void nav("/");
    });

  return (
    <section className="panel panel-pad gd-composer">
      <label className="label" htmlFor="gd-reply">
        Reply as {labels.gold || "Gold"}
      </label>
      <AutoTextarea
        id="gd-reply"
        minRows={4}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder="Steps, the console path, or what to send you; the team sees this on their board"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void reply(false); // reply() shows its own errors
          }
        }}
      />
      <div className="gd-composer-actions">
        <Button
          variant="primary"
          icon={<Send size={15} />}
          busy={busy === "reply"}
          disabled={!body.trim() || !!busy}
          onClick={() => reply(false)}
          kbd="Ctrl↵"
        >
          Reply
        </Button>
        <Button
          icon={<CheckCircle2 size={15} />}
          busy={busy === "resolve"}
          disabled={!body.trim() || !!busy}
          onClick={() => reply(true)}
        >
          Reply and resolve
        </Button>
        <span className="spacer" />
        <Button variant="ghost" busy={busy === "close"} disabled={!!busy} onClick={resolveOnly}>
          Resolve without replying
        </Button>
      </div>
    </section>
  );
}

/** What stays in the box once `sent` is posted: nothing, or what was typed after it while the post was in flight. */
function afterPosting(current: string, sent: string): string {
  return current.startsWith(sent) ? current.slice(sent.length).trimStart() : current;
}
