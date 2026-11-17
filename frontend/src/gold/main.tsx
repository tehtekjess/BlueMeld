import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@shared/styles/index";
import "./gold.css";
import "./tasks.css";
import { AppRoot } from "@shared/auth";
import { GoldApp } from "./GoldApp";

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <AppRoot app="gold">
        <BrowserRouter basename="/gold">
          <GoldApp />
        </BrowserRouter>
      </AppRoot>
    </StrictMode>,
  );
