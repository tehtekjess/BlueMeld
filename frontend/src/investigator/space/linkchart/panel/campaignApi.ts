// The campaign panel's writes. Each refreshes the chart on success, and reports a failure as a toast,
// except forgetting, whose confirmation dialog shows it. Patching and drafting settle only once the
// chart has reloaded, so the button that ran them stays busy until the panel shows the change.

import { api } from "@shared/api";
import { toast, toastError } from "@shared/toast";
import type { ChartCtx } from "../chartCtx";

/** Changes a campaign's fields; `msg` is a toast to show when it worked. Resolves to whether it was saved
 * (a failure is toasted), so a form can stay open with what was typed. */
export type PatchCampaign = (body: Record<string, unknown>, msg?: string) => Promise<boolean>;

/** A `PatchCampaign` for one campaign. */
export function campaignPatcher(ctx: ChartCtx, campaignId: string): PatchCampaign {
  return async (body, msg) => {
    try {
      await api.patch(`/campaigns/${campaignId}`, body);
    } catch (e) {
      toastError(e);
      return false;
    }
    if (msg) toast(msg);
    await ctx.refresh();
    return true;
  };
}

/** Asks the assistant (or the outline) to draft the campaign's theory again from its boards. */
export async function redraftTheory(ctx: ChartCtx, campaignId: string): Promise<void> {
  try {
    await api.post(`/campaigns/${campaignId}/draft`);
    await ctx.refresh();
  } catch (e) {
    toastError(e);
  }
}

/**
 * Forgets a campaign's name: its boards stay connected as an unnamed group. It runs as a Confirm's
 * `onConfirm`, so a failure is thrown for the dialog to show, not toasted.
 */
export async function forgetCampaign(ctx: ChartCtx, campaignId: string): Promise<void> {
  await api.del(`/campaigns/${campaignId}`);
  ctx.select(null);
  void ctx.refresh();
}
