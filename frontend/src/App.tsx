import { useEffect } from "react";
import "./index.css";
import Router from "@/router";
import { watchSessionAcrossTabs } from "@/lib/session";

export default function App() {
  // Logging out (or in as someone else) in one tab refreshes the others — no stale session data.
  useEffect(() => watchSessionAcrossTabs(), []);
  return <Router />;
}
