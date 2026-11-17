import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@shared/styles/index";
import "@shared/map/map.css";
import "@shared/replay/replay.css";
// One stylesheet in four consecutive parts: keep this order, the cascade depends on it.
import "./styles/console.css";
import "./styles/editor.css";
import "./styles/pages.css";
import "./styles/cop.css";
import { AppRoot } from "@shared/auth";
import { IntelApp } from "./IntelApp";

const root = document.getElementById("root");
if (!root) throw new Error("The Intel page has no #root element to render into.");
createRoot(root).render(
  <StrictMode>
    <AppRoot app="intel">
      <BrowserRouter basename="/intel">
        <IntelApp />
      </BrowserRouter>
    </AppRoot>
  </StrictMode>,
);
