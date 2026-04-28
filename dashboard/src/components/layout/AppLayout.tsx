import { Outlet } from "react-router-dom";
import { Sidebar } from "./Sidebar";

export function AppLayout() {
  return (
    <div className="flex h-screen overflow-hidden" style={{ background: "#060C18" }}>
      <Sidebar />
      {/* flex-1 + overflow-auto: normal pages scroll freely; editor uses h-full internally */}
      <main className="flex-1 flex flex-col overflow-auto" style={{ marginLeft: 220 }}>
        <Outlet />
      </main>
    </div>
  );
}
