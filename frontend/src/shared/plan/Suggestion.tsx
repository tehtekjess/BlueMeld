import type { ReactElement } from "react";
import { useMe } from "../auth";
import type { PlanPerson } from "../types";
import { ApproveButtons, SuggestionHead, WithdrawButton, type DecisionWords } from "./bits";

export interface SuggestionProps {
  /** What was suggested: a hypothesis or a question, or a change to one. */
  item: { id: string; by: PlanPerson; at: string | null };
  /** Whether the reader approves or declines it. */
  decides: boolean;
  changes: {
    approve: (id: string) => Promise<unknown>;
    decline: (id: string) => Promise<unknown>;
    withdraw: (id: string) => Promise<unknown>;
  };
  /** The id of the words it is about, which describe each button. */
  textId: string;
  /** What the toasts say; a suggested change's, by default. */
  said?: DecisionWords;
}

/** Who suggested it and who decides, then Approve and Decline for someone who decides, or Withdraw for whoever
 * suggested it. */
export function Suggestion({ item, decides, changes, textId, said }: SuggestionProps): ReactElement {
  const mine = item.by.id === useMe().user.id;
  return (
    <SuggestionHead who={mine ? "you" : (item.by.name ?? "someone")} at={item.at} decides={decides}>
      {decides && (
        <ApproveButtons
          onApprove={() => changes.approve(item.id)}
          onDecline={() => changes.decline(item.id)}
          said={said}
          describedBy={textId}
        />
      )}
      {mine && !decides && (
        <WithdrawButton onWithdraw={() => changes.withdraw(item.id)} said={said} describedBy={textId} />
      )}
    </SuggestionHead>
  );
}
