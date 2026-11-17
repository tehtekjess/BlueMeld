// The low / medium / high control for events, TTP reports and the assessment.
import type { ReactElement } from "react";
import { Seg } from "@shared/ui/Seg";

/** The confidence levels, lowest first. */
export const CONFIDENCE = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

export interface ConfidenceSegProps {
  value: string | null | undefined;
  onChange: (v: string) => void;
}

export function ConfidenceSeg({ value, onChange }: ConfidenceSegProps): ReactElement {
  return <Seg value={value || ""} onChange={onChange} options={CONFIDENCE} />;
}
