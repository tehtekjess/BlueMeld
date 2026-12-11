import type { ReactElement } from "react";
import { ChevronDown, Download } from "lucide-react";
import { download } from "../api";
import { ActionMenu } from "../ui/ActionMenu";
import { useSubmit } from "../ui/useSubmit";

/** The files a plan downloads as (SPEC 4.17): each one's name under the plan's address, and in the menu. */
const PLAN_FILES = [
  { file: "questions", label: "Questions (CSV)" },
  { file: "queries", label: "Queries and actions (CSV)" },
] as const;

type PlanFile = (typeof PLAN_FILES)[number]["file"];

/** The team's plan for whoever works in a spreadsheet: its questions, a row each, or the queries and actions of their
 * investigation plans, a row each. One file at a time: the button shows it is working until the file arrives, and a
 * failure is a toast. */
export function PlanDownload({ wsId }: { wsId: string }): ReactElement {
  const { submit, busy } = useSubmit((file: PlanFile) => download(`/workspaces/${wsId}/plan/export/${file}.csv`));
  return (
    <ActionMenu
      align="right"
      button={{
        content: (
          <>
            Download
            <ChevronDown size={14} aria-hidden />
          </>
        ),
        icon: <Download size={14} aria-hidden />,
        label: "Download the plan",
        size: "sm",
        busy,
      }}
      groups={[{ actions: PLAN_FILES.map(({ file, label }) => ({ label, onPick: () => void submit(file) })) }]}
    />
  );
}
