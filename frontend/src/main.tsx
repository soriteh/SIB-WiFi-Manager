import React from "react";
import ReactDOM from "react-dom/client";
import AuthGate from "./AuthGate";
import TicketClaimPage from "./TicketClaimPage";
import "./styles.css";

const isPublicTicketClaim = window.location.pathname.replace(/\\/+$/, "") === "/ticket-claim";

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {isPublicTicketClaim ? <TicketClaimPage /> : <AuthGate />}
  </React.StrictMode>
);
