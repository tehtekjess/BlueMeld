import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@shared/styles/index";
// One stylesheet in consecutive parts; the order is the cascade.
import "./management.css";
import "./management-version.css";
import "./management-dashboard.css";
import "./management-live.css";
import "./management-cop.css";
import { AppRoot } from "@shared/auth";
import { ManagementApp } from "./ManagementApp";

// Management reads at a larger size: summary first, generous spacing.
document.documentElement.style.setProperty("--scale", "1.1");

const root = document.getElementById("root");
if (!root) throw new Error("The management page has no #root element to render into.");
createRoot(root).render(
  <StrictMode>
    <AppRoot app="management">
      <BrowserRouter basename="/management">
        <ManagementApp />
      </BrowserRouter>
    </AppRoot>
  </StrictMode>,
);
