import type { ReactElement } from "react";
import { Info } from "lucide-react";
import type { OrgSettings } from "@shared/types";

/** What a COP system stands for under the organization's network model. */
export function NetworkModelNote({ model }: { model: OrgSettings["network_model"] }): ReactElement {
  return (
    <div className="callout callout-info small cop-model">
      <Info size={15} />
      {model === "separate_enclaves" ? (
        <div>
          <b>Separate enclaves.</b> Each team defends its own copy of the network. A COP system stands for "the same
          machine" across enclaves: the team systems linked to it are <i>copies</i>, one per enclave, not one shared
          host. Actor replays show one player per enclave.
        </div>
      ) : (
        <div>
          <b>Shared network.</b> Every team looks at the same machines. A COP system is one real machine, and the team
          systems linked to it are the same host seen by several teams. Actor replays run once across the COP.
        </div>
      )}
    </div>
  );
}
