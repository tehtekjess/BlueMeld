import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import "@shared/styles/index";
import "./admin.css";
import { AppRoot } from "@shared/auth";
import { AdminApp } from "./AdminApp";

const root = document.getElementById("root");
if (!root) throw new Error("The admin page has no #root element to render into.");
createRoot(root).render(
  <StrictMode>
    <AppRoot app="admin">
      <BrowserRouter basename="/admin">
        <AdminApp />
      </BrowserRouter>
    </AppRoot>
  </StrictMode>,
);
