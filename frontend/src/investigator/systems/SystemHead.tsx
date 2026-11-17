// The system drawer's header: device badge, name, and a line of facts (device, kind, space, role, COP).
import type { ReactElement } from "react";
import { Cloud, Lock } from "lucide-react";
import { DeviceBadge } from "@shared/map/DeviceBadge";
import { deviceOf } from "@shared/map/devices";
import type { SystemHub } from "@shared/types";
import { SYSTEM_KIND_LABEL } from "./kinds";

/** A system's name and what it is, for the drawer header. */
export function SystemHead({ s }: { s: SystemHub }): ReactElement {
  return (
    <>
      <div className="row" style={{ gap: 8 }}>
        <DeviceBadge system={s} size={30} />
        <h2 className="sys-title ellipsis">{s.label}</h2>
      </div>
      <div className="row-wrap small muted" style={{ gap: 6, marginTop: 3 }}>
        <span>{deviceOf(s).label}</span>
        {s.kind !== "host" && (
          <>
            <span>·</span>
            <span>{SYSTEM_KIND_LABEL[s.kind] || s.kind}</span>
          </>
        )}
        <span>·</span>
        <span>
          {s.band} space
          {s.band_locked && (
            <span title="The band was set by hand and stays put when subnets change">
              {" "}
              <Lock size={10} />
            </span>
          )}
        </span>
        {s.role && (
          <>
            <span>·</span>
            <span className="ellipsis">{s.role}</span>
          </>
        )}
        {s.cop_system_id && (
          <span
            className="badge badge-intel"
            title="Linked to the common operating picture: COP releases update it, your team's edits are kept"
          >
            <Cloud size={10} /> COP
          </span>
        )}
      </div>
    </>
  );
}
