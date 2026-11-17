import { useState } from "react";
import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { Campaign } from "@shared/types";
import type { ChartCtx } from "../chartCtx";
import type { VGroup } from "../model";

/** The "name this group" form's draft, and creating the campaign from it. */
export interface NameCampaignDraft {
  name: string;
  setName: (v: string) => void;
  conf: Campaign["confidence"];
  setConf: (v: Campaign["confidence"]) => void;
  actor: string;
  setActor: (v: string) => void;
  busy: boolean;
  /** Creates the campaign (with a drafted theory) and selects it; a missing name is a toast. */
  create: () => Promise<void>;
}

/**
 * The draft for naming an unnamed group. It lives with the group's panel, so it survives the form
 * being hidden while the chart is shown "as of" a past date.
 */
export function useNameCampaign(ctx: ChartCtx, g: VGroup): NameCampaignDraft {
  const [name, setName] = useState("");
  const [conf, setConf] = useState<Campaign["confidence"]>("suspected");
  const [actor, setActor] = useState("");
  const [busy, setBusy] = useState(false);
  const create = async (): Promise<void> => {
    if (!name.trim()) {
      toast("Name the campaign first", { error: true });
      return;
    }
    setBusy(true);
    try {
      const c = await api.post<Campaign>(`/workspaces/${ctx.wsId}/campaigns`, {
        name: name.trim(),
        board_ids: g.data.board_ids,
        confidence: conf,
        threat_actor_id: actor || null,
        draft: true,
      });
      toast(`Named: ${c.name}`);
      // select it once the chart has it, so the panel shows the campaign and not "isn't on the chart"
      await ctx.refresh();
      ctx.select({ kind: "group", id: c.id });
    } catch (e) {
      toastError(e);
    } finally {
      setBusy(false);
    }
  };
  return { name, setName, conf, setConf, actor, setActor, busy, create };
}
