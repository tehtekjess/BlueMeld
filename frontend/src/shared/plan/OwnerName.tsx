import type { ReactElement } from "react";
import type { PlanPerson } from "../types";

export interface OwnerNameProps {
  owner: PlanPerson | null;
  /** The id of whoever reads it. */
  readerId: string;
}

/** Who owns a question: "You", for the reader; "Nobody" for none. */
export function OwnerName({ owner, readerId }: OwnerNameProps): ReactElement {
  if (!owner) return <>Nobody</>;
  return owner.id === readerId ? <strong>You</strong> : <>{owner.name ?? "Someone"}</>;
}
