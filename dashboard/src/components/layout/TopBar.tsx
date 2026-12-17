import { Bell, Search } from "lucide-react";
import { useAppSelector } from "@/store/hooks";
import { t } from "@/i18n";

interface TopBarProps {
  title: string;
  subtitle?: string;
}

export function TopBar({ title, subtitle }: TopBarProps) {
  const { user } = useAppSelector((s) => s.auth);

  return (
    <header style={{
      height: 60, position: "sticky", top: 0, zIndex: 20,
      background: "rgba(11,21,36,0.92)",
      backdropFilter: "blur(12px)",
      borderBottom: "1px solid #1A2E48",
      display: "flex", alignItems: "center",
      justifyContent: "space-between",
      padding: "0 24px",
    }}>
      {/* Page title */}
      <div>
        <h1 style={{
          fontFamily: "'Marion', Georgia, serif",
          fontWeight: 700, fontSize: 16,
          color: "#EDF2FA", letterSpacing: -0.3, lineHeight: 1,
        }}>
          {title}
        </h1>
        {subtitle && (
          <p style={{ fontSize: 11, color: "#4A6480", marginTop: 2 }}>{subtitle}</p>
        )}
      </div>

      {/* Right actions */}
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        {/* Search */}
        <div style={{ position: "relative" }}>
          <Search size={13} style={{
            position: "absolute", insetInlineStart: 10, top: "50%",
            transform: "translateY(-50%)", color: "#4A6480",
          }} />
          <input
            placeholder={t("topBar.quickSearch")}
            style={{
              width: 180, background: "#0F1E34", border: "1px solid #1A2E48",
              borderRadius: 8, paddingInlineStart: 30, paddingInlineEnd: 12,
              paddingTop: 7, paddingBottom: 7,
              fontSize: 12, color: "#8FA8CC", outline: "none",
              fontFamily: "'Alexandria', sans-serif",
            }}
            onFocus={(e) => { e.target.style.borderColor = "#2273C4"; }}
            onBlur={(e) => { e.target.style.borderColor = "#1A2E48"; }}
          />
        </div>

        {/* Notifications */}
        <button type="button" aria-label={t("topBar.notifications")} style={{
          width: 34, height: 34, borderRadius: 8, border: "1px solid #1A2E48",
          background: "#0F1E34", display: "flex", alignItems: "center",
          justifyContent: "center", cursor: "pointer", position: "relative",
          color: "#4A6480", transition: "all 0.2s",
        }}
          onMouseEnter={(e) => { e.currentTarget.style.borderColor = "#243D5E"; e.currentTarget.style.color = "#8FA8CC"; }}
          onMouseLeave={(e) => { e.currentTarget.style.borderColor = "#1A2E48"; e.currentTarget.style.color = "#4A6480"; }}
        >
          <Bell size={14} />
          <div style={{
            position: "absolute", top: 6, insetInlineEnd: 6,
            width: 6, height: 6, borderRadius: "50%",
            background: "#C99020", border: "1.5px solid #0B1524",
          }} />
        </button>

        {/* Avatar */}
        <div style={{
          width: 34, height: 34, borderRadius: 8,
          background: "linear-gradient(135deg, #1A5FA0, #0E3D75)",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 12, fontWeight: 700, color: "white",
          border: "1px solid rgba(26,95,160,0.5)",
        }}>
          {user?.phone_number?.[0] ?? "S"}
        </div>
      </div>
    </header>
  );
}
