import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import StudentRegistrationPage from "./StudentRegistrationPage";
import VoucherStatusPage from "./VoucherStatusPage";
import "./styles.css";

const pathname = window.location.pathname;
const registrationToken = pathname.match(/^\/voucher\/([A-Za-z0-9_-]+)\/register\/?$/)?.[1];
const voucherToken = pathname.match(/^\/voucher\/([A-Za-z0-9_-]+)\/?$/)?.[1];

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {registrationToken ? (
      <StudentRegistrationPage token={registrationToken} />
    ) : voucherToken ? (
      <VoucherStatusPage token={voucherToken} />
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
