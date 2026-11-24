import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import "./index.css";
import Router from "@/router";
import { watchSessionAcrossTabs } from "@/lib/session";

export default function App() {
  // Subscribing here re-renders the whole tree when the language changes, so helpers that read
  // the language outside React (formatPrice, validation messages, SITE_CONFIG) update too —
  // without remounting, so half-filled forms keep their state.
  useTranslation();
  // Logging out (or in as someone else) in one tab refreshes the others — no stale session data.
  useEffect(() => watchSessionAcrossTabs(), []);
  return <Router />;
}
