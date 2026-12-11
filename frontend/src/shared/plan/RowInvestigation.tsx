// Which of the question's investigations works a technical question (SPEC 2.21), on its row.
import type { ReactElement } from "react";
import { Link } from "react-router-dom";
import { ChevronDown } from "lucide-react";
import type { TechQuestion } from "../types";
import { ActionMenu, type MenuAction } from "../ui/ActionMenu";
import { investigationName, workWords } from "./links";
import { useTechBoards } from "./techBoards";
import { useTechWork } from "./techWork";
import { useInvestigationNoun } from "./useInvestigationNoun";

export interface RowInvestigationProps {
  t: TechQuestion;
  /** The id of the technical question's words. */
  textId: string;
}

/** A link to the investigation that works it, and for someone who works on it, a menu to say which. */
export function RowInvestigation({ t, textId }: RowInvestigationProps): ReactElement | null {
  const { works } = useTechWork();
  const { boardPath } = useTechBoards();
  const inv = t.investigation;
  // one that is answered needs nobody to work it
  if (!inv && (!works || t.answer)) return null;
  return (
    <div className="plan-tech-worked">
      {inv && (
        <Link
          to={boardPath(inv.id)}
          title={`${investigationName(inv)} · ${workWords(inv)}`}
          className="plan-tech-worked-link"
        >
          Worked in {investigationName(inv)}
        </Link>
      )}
      {works && <ChooseInvestigation t={t} textId={textId} />}
    </div>
  );
}

/** The menu that says which works it: one linked to the question, or none; one that is started; or one to link. A
 * technical question that is worked leaves its investigation before another is started from it. */
function ChooseInvestigation({ t, textId }: RowInvestigationProps): ReactElement {
  const { investigations, workIn, start, link } = useTechBoards();
  const noun = useInvestigationNoun();
  const now = t.investigation;
  const choices: MenuAction[] = investigations.map((inv) => ({
    label: investigationName(inv),
    chosen: inv.id === now?.id,
    onPick: () => inv.id !== now?.id && workIn(t, inv),
  }));
  const none: MenuAction = { label: "None", chosen: !now, onPick: () => now && workIn(t, null) };
  const starts = start && !now ? [{ label: `Start ${noun.a}`, onPick: () => start(t) }] : [];
  return (
    <ActionMenu
      button={{
        content: (
          <>
            {!now && `Work it in ${noun.a}`}
            <ChevronDown size={14} aria-hidden />
          </>
        ),
        label: now ? `Change the ${noun.one}` : undefined,
        describedBy: textId,
        size: "sm",
        variant: "ghost",
      }}
      placement="fixed"
      groups={[
        { label: "Worked in", actions: choices.length > 0 ? [...choices, none] : [] },
        { actions: [...starts, { label: `Link ${noun.a}`, onPick: link }] },
      ]}
    />
  );
}
