// Entry point of the sign-in page (`/`).
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@shared/styles/index";
import { Login } from "./Login";
import "./login.css";

const root = document.getElementById("root");
if (root)
  createRoot(root).render(
    <StrictMode>
      <Login />
    </StrictMode>,
  );
