import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft } from "lucide-react";

/** The "← Reports" link at the top of a detail page. */
export function BackLink({ to, label }: { to: string; label: string }): ReactElement {
  return (
    <Link to={to} className="mg-back">
      <ArrowLeft size={15} /> {label}
    </Link>
  );
}
