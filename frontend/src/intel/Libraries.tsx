import { useState, type ReactElement } from "react";
import { useLabels } from "@shared/auth";
import { Tabs } from "@shared/ui/Tabs";
import { PageHead } from "./common/PageHead";
import { CoachControls } from "./libraries/CoachControls";
import { ListEditor } from "./libraries/ListEditor";
import { CANNED_QUESTIONS, DATA_SOURCES, QUESTION_BANK, type LibraryList } from "./libraries/lists";
import { TemplatesEditor } from "./templates/TemplatesEditor";

type LTab = "templates" | "questions" | "sources" | "canned" | "coach";

/** The list tabs and the library each edits. */
const LIST_TABS: Readonly<Partial<Record<LTab, LibraryList>>> = {
  questions: QUESTION_BANK,
  sources: DATA_SOURCES,
  canned: CANNED_QUESTIONS,
};

/** What the Intel cell maintains for the teams: TTP templates, the coach's libraries, canned
 * questions and coach controls. */
export function Libraries(): ReactElement {
  const labels = useLabels();
  const [tab, setTab] = useState<LTab>("templates");
  const list = LIST_TABS[tab];
  return (
    <div className="page">
      <PageHead
        title="Libraries"
        sub={`What the ${labels.intel_cell} maintains for the teams: the TTP report templates, the coach's question bank and data-source catalog, the canned questions, and coach controls.`}
      />
      <div style={{ marginBottom: 12 }}>
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: "templates", label: "TTP templates" },
            { value: "questions", label: "Question bank" },
            { value: "sources", label: "Data sources" },
            { value: "canned", label: "Canned questions" },
            { value: "coach", label: "Coach controls" },
          ]}
        />
      </div>
      {tab === "templates" && <TemplatesEditor />}
      {list && <ListEditor key={tab} {...list} />}
      {tab === "coach" && <CoachControls />}
    </div>
  );
}
