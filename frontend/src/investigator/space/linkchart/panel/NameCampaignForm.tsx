import type { ReactElement } from "react";
import type { Campaign, ThreatActor } from "@shared/types";
import { Button } from "@shared/ui/Button";
import type { QueryLike } from "@shared/ui/QueryState";
import { QueryView } from "@shared/ui/QueryView";
import { Seg } from "@shared/ui/Seg";
import { CONFIDENCE_OPTIONS } from "./panelText";
import type { NameCampaignDraft } from "./useNameCampaign";

/** The form that names an unnamed group as a candidate campaign, with a suspected actor and a confidence. */
export function NameCampaignForm({
  draft,
  actors,
}: {
  draft: NameCampaignDraft;
  /** The threat actors to suspect, as loaded; naming works without them. */
  actors: QueryLike<ThreatActor[]>;
}): ReactElement {
  return (
    <div className="lc-form">
      <label className="small" style={{ fontWeight: 700 }} htmlFor="lc-name">
        Campaign name
      </label>
      <input
        id="lc-name"
        className="input"
        value={draft.name}
        onChange={(e) => draft.setName(e.target.value)}
        placeholder="e.g. VPN spray to a service account"
      />
      <label className="small" style={{ fontWeight: 700 }} htmlFor="lc-actor">
        Suspected actor (optional)
      </label>
      <QueryView query={actors} errorTitle="Could not load the threat actors" loadingLabel="Loading the actors…">
        {(list) => (
          <select id="lc-actor" className="select" value={draft.actor} onChange={(e) => draft.setActor(e.target.value)}>
            <option value="">Not sure yet</option>
            {list.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        )}
      </QueryView>
      <Seg<Campaign["confidence"]> value={draft.conf} onChange={draft.setConf} options={CONFIDENCE_OPTIONS} />
      <Button variant="primary" busy={draft.busy} onClick={draft.create}>
        Name it and draft a theory
      </Button>
    </div>
  );
}
