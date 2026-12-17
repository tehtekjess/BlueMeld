import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import "@shared/styles/index";
import "./styles/space.css";
import "./styles/pages.css";
import "./styles/systems.css";
import "./styles/merge-import.css";
import "./styles/extras.css";
import { AppRoot } from "@shared/auth";
import { BoardRedirect, Home } from "./Entry";
import { WorkspaceLayout } from "./WorkspaceLayout";
import { SpaceView } from "./space/SpaceView";
import { DetailsWindow } from "./board/DetailsWindow";
import { InvestigationPage } from "./board/InvestigationPage";
import { EnvironmentPage } from "./environment/EnvironmentPage";
import { BulletinsPage } from "./BulletinsPage";
import { AttackPage } from "./AttackPage";
import { BriefsPage } from "./BriefsPage";
import { TechniquePage } from "./TechniquePage";
import { TeamPlanPage } from "./plan/TeamPlanPage";
import { TeamQuestionPage } from "./plan/TeamQuestionPage";

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("The page has no root element to render the investigator into.");

createRoot(rootElement).render(
  <StrictMode>
    <AppRoot app="investigator">
      <BrowserRouter basename="/app">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/i/:invId" element={<BoardRedirect />} />
          <Route path="/w/:wsId/i/:invId/details" element={<DetailsWindow />} />
          <Route path="/w/:wsId" element={<WorkspaceLayout />}>
            <Route index element={<SpaceView />} />
            <Route path="i/:invId" element={<InvestigationPage />} />
            <Route path="plan" element={<TeamPlanPage />} />
            <Route path="plan/:pqId" element={<TeamQuestionPage />} />
            <Route path="environment" element={<EnvironmentPage />} />
            <Route path="bulletins" element={<BulletinsPage />} />
            <Route path="attack" element={<AttackPage />} />
            <Route path="briefs" element={<BriefsPage />} />
            <Route path="attack/:techId" element={<TechniquePage />} />
          </Route>
          <Route path="*" element={<Home />} />
        </Routes>
      </BrowserRouter>
    </AppRoot>
  </StrictMode>,
);
