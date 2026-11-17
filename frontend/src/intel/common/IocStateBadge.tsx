import type { ReactElement } from "react";
import { IOC_LABEL } from "@shared/format";
import { cx } from "@shared/ui/cx";
import type { IocState } from "@shared/types";

const IOC_BADGE: Readonly<Record<IocState, string>> = {
  yes: "badge-danger",
  candidate: "badge-warn",
  no: "badge-outline",
  unassessed: "",
};

/** An observable's IOC state as a badge. */
export function IocStateBadge({ state }: { state: IocState }): ReactElement {
  return <span className={cx("badge", IOC_BADGE[state])}>{IOC_LABEL[state] || state}</span>;
}
