import { useState } from "react";
import { ShieldCheck, ShieldAlert, Plus, Trash2, Eye, EyeOff, Check, X } from "lucide-react";
import { TopBar } from "@/components/layout/TopBar";
import { useAppSelector } from "@/store/hooks";
import {
  useGetStaffUsersQuery, useCreateStaffUserMutation,
  useUpdateStaffUserMutation, useDeleteStaffUserMutation,
} from "@/services/settingsApi";

export function StaffPage() {
  const { user: me } = useAppSelector((s) => s.auth);

  const { data: staff = [], isLoading } = useGetStaffUsersQuery();
  const [create] = useCreateStaffUserMutation();
  const [update] = useUpdateStaffUserMutation();
  const [remove] = useDeleteStaffUserMutation();

  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ phone_number: "", password: "", is_superuser: false, role: "Teacher" });
  const [showPw, setShowPw] = useState(false);

  const [resetFor, setResetFor] = useState<number | null>(null);
  const [newPw, setNewPw] = useState("");
  const [showNewPw, setShowNewPw] = useState(false);

  async function handleCreate() {
    if (!form.phone_number.trim() || form.password.length < 8) return;
    await create({
      roles: form.is_superuser ? [] : [form.role],
      phone_number: form.phone_number,
      password: form.password,
      is_superuser: form.is_superuser,
      is_staff: true,
      user_type: "ADMIN",
    });
    setForm({ phone_number: "", password: "", is_superuser: false, role: "Teacher" });
    setShowCreate(false);
    setShowPw(false);
  }

  async function handleResetPassword(id: number) {
    if (!newPw.trim() || newPw.length < 8) return;
    await update({ id, password: newPw });
    setResetFor(null);
    setNewPw("");
    setShowNewPw(false);
  }

  return (
    <div>
      <TopBar title="Staff Users" subtitle="Manage dashboard access — no Django admin required" />
      <div style={{ padding: "28px" }}>

        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
          <span style={{ fontSize: 12, color: "#4A6480" }}>{staff.length} staff members</span>
          {me?.is_superuser && (
            <button className="btn-primary" onClick={() => { setShowCreate(true); setShowPw(false); }}>
              <Plus size={14} /> Add Staff User
            </button>
          )}
        </div>

        {/* Create form */}
        {showCreate && (
          <div style={{ marginBottom: 20, padding: 20, borderRadius: 12, background: "#0F1E34", border: "1px solid #1A2E48" }}>
            <h3 style={{ fontSize: 14, fontWeight: 600, color: "#EDF2FA", marginBottom: 16 }}>New Staff User</h3>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 14 }}>
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#4A6480", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 6 }}>
                  Phone Number
                </label>
                <input
                  autoFocus
                  className="ce-input"
                  value={form.phone_number}
                  onChange={(e) => setForm({ ...form, phone_number: e.target.value })}
                  placeholder="01XXXXXXXXX"
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#4A6480", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 6 }}>
                  Password
                </label>
                <div style={{ position: "relative" }}>
                  <input
                    className="ce-input"
                    type={showPw ? "text" : "password"}
                    value={form.password}
                    onChange={(e) => setForm({ ...form, password: e.target.value })}
                    placeholder="Min 8 characters, not only digits"
                    style={{ paddingRight: 42 }}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw(!showPw)}
                    style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "#4A6480", display: "flex" }}
                  >
                    {showPw ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </div>
            </div>
            <label style={{ display: "block", marginBottom: 14, maxWidth: 320 }}>
              <span style={{ display: "block", fontSize: 11, fontWeight: 600, color: "#4A6480", textTransform: "uppercase", letterSpacing: 0.8, marginBottom: 6 }}>Role</span>
              <select className="ce-input" value={form.role} disabled={form.is_superuser} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="Teacher">Teacher — own content, reuse others'</option>
                <option value="Content Manager">Content Manager — all content</option>
                <option value="Student Affairs">Student Affairs — approvals & student data</option>
                <option value="Sales">Sales — orders & licenses</option>
                <option value="Administrator">Administrator — everything except staff management</option>
              </select>
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16, cursor: "pointer", width: "fit-content" }}>
              <input
                type="checkbox"
                checked={form.is_superuser}
                onChange={(e) => setForm({ ...form, is_superuser: e.target.checked })}
                style={{ accentColor: "#C99020", width: 15, height: 15 }}
              />
              <span style={{ fontSize: 12, color: "#8FA8CC" }}>
                Grant <span style={{ color: "#C99020", fontWeight: 600 }}>superuser</span> access (full permissions including creating other staff)
              </span>
            </label>
            <div style={{ display: "flex", gap: 8 }}>
              <button className="btn-primary" onClick={handleCreate}>
                <Plus size={13} /> Create User
              </button>
              <button className="btn-secondary" onClick={() => { setShowCreate(false); setShowPw(false); }}>
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Staff table */}
        <div className="ce-card" style={{ overflow: "hidden" }}>
          <div style={{
            display: "grid", gridTemplateColumns: "1fr auto auto auto",
            gap: 16, padding: "10px 20px", borderBottom: "1px solid #1A2E48",
            fontSize: 10, fontWeight: 700, color: "#2E5080", textTransform: "uppercase", letterSpacing: 0.8,
          }}>
            <div>User</div>
            <div>Role</div>
            <div>Status</div>
            <div>Actions</div>
          </div>

          {isLoading ? (
            <div style={{ textAlign: "center", padding: "48px 20px", color: "#4A6480" }}>Loading staff...</div>
          ) : staff.length === 0 ? (
            <div style={{ textAlign: "center", padding: "48px 20px", color: "#4A6480" }}>No staff users found</div>
          ) : staff.map((s) => (
            <div key={s.id}>
              <div
                className="ce-row"
                style={{ display: "grid", gridTemplateColumns: "1fr auto auto auto", gap: 16, alignItems: "center" }}
              >
                {/* Identity */}
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <div style={{
                    width: 38, height: 38, borderRadius: 10, flexShrink: 0,
                    background: s.id === me?.id
                      ? "linear-gradient(135deg, #C99020, #A07010)"
                      : "linear-gradient(135deg, #1A5FA0, #0E3D75)",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    fontSize: 14, fontWeight: 700, color: "white",
                    boxShadow: s.id === me?.id ? "0 0 14px rgba(201,144,32,0.35)" : "0 0 14px rgba(26,95,160,0.3)",
                  }}>
                    {s.phone_number[0]}
                  </div>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "#EDF2FA", fontFamily: "monospace" }}>
                      {s.phone_number}
                    </div>
                    <div style={{ fontSize: 10, color: s.id === me?.id ? "#C99020" : "#4A6480", marginTop: 2 }}>
                      {s.id === me?.id ? "You (current session)" : `Joined ${new Date(s.date_joined).toLocaleDateString("en-GB")}`}
                    </div>
                  </div>
                </div>

                {/* Role */}
                <span className={`badge ${s.is_superuser ? "badge-gold" : "badge-blue"}`}
                  style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  {s.is_superuser ? <ShieldCheck size={10} /> : <ShieldAlert size={10} />}
                  {s.is_superuser ? "Superuser" : (s.roles?.join(", ") || "No role")}
                </span>

                {/* Active status */}
                <span className={`badge ${s.is_active ? "badge-green" : "badge-dim"}`}>
                  {s.is_active ? "Active" : "Disabled"}
                </span>

                {/* Actions — only superuser can manage others; can't manage self */}
                {me?.is_superuser && s.id !== me?.id ? (
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <button
                      title={s.is_superuser ? "Demote to staff" : "Promote to superuser"}
                      onClick={() => update({ id: s.id, is_superuser: !s.is_superuser })}
                      style={{ padding: "5px 10px", borderRadius: 6, border: "none", background: "rgba(201,144,32,0.12)", color: "#C99020", cursor: "pointer", fontSize: 11, fontFamily: "'Alexandria', sans-serif" }}
                    >
                      {s.is_superuser ? "Demote" : "Promote"}
                    </button>
                    <button
                      onClick={() => update({ id: s.id, is_active: !s.is_active })}
                      style={{ padding: "5px 10px", borderRadius: 6, border: "none", background: "rgba(26,95,160,0.12)", color: "#3A8FE0", cursor: "pointer", fontSize: 11, fontFamily: "'Alexandria', sans-serif" }}
                    >
                      {s.is_active ? "Disable" : "Enable"}
                    </button>
                    <button
                      onClick={() => { setResetFor(resetFor === s.id ? null : s.id); setNewPw(""); setShowNewPw(false); }}
                      style={{ padding: "5px 10px", borderRadius: 6, border: "none", background: "rgba(167,139,250,0.12)", color: "#A78BFA", cursor: "pointer", fontSize: 11, fontFamily: "'Alexandria', sans-serif" }}
                    >
                      Reset PW
                    </button>
                    <button
                      onClick={() => { if (confirm(`Delete user ${s.phone_number}? This cannot be undone.`)) remove(s.id); }}
                      style={{ padding: "5px 8px", borderRadius: 6, border: "none", background: "rgba(239,68,68,0.1)", color: "#FCA5A5", cursor: "pointer", display: "flex" }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ) : (
                  <div />
                )}
              </div>

              {/* Inline password reset */}
              {resetFor === s.id && (
                <div style={{
                  margin: "0 20px 14px", padding: "12px 14px",
                  borderRadius: 10, background: "rgba(167,139,250,0.06)", border: "1px solid rgba(167,139,250,0.18)",
                }}>
                  <div style={{ fontSize: 11, color: "#A78BFA", marginBottom: 8, fontWeight: 600 }}>
                    Set new password for {s.phone_number}
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <div style={{ position: "relative", flex: 1 }}>
                      <input
                        autoFocus
                        className="ce-input"
                        type={showNewPw ? "text" : "password"}
                        value={newPw}
                        onChange={(e) => setNewPw(e.target.value)}
                        placeholder="New password (min 6 characters)"
                        style={{ paddingRight: 42 }}
                        onKeyDown={(e) => e.key === "Enter" && handleResetPassword(s.id)}
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewPw(!showNewPw)}
                        style={{ position: "absolute", right: 12, top: "50%", transform: "translateY(-50%)", background: "none", border: "none", cursor: "pointer", color: "#4A6480", display: "flex" }}
                      >
                        {showNewPw ? <EyeOff size={13} /> : <Eye size={13} />}
                      </button>
                    </div>
                    <button className="btn-primary" style={{ padding: "0 14px", height: 38, flexShrink: 0 }} onClick={() => handleResetPassword(s.id)}>
                      <Check size={13} />
                    </button>
                    <button className="btn-secondary" style={{ padding: "0 10px", height: 38, flexShrink: 0 }} onClick={() => { setResetFor(null); setNewPw(""); }}>
                      <X size={13} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        {!me?.is_superuser && (
          <div style={{
            marginTop: 16, display: "flex", gap: 10, padding: "12px 16px",
            borderRadius: 10, background: "rgba(26,95,160,0.06)", border: "1px solid rgba(26,95,160,0.15)",
          }}>
            <ShieldAlert size={14} style={{ color: "#3A8FE0", flexShrink: 0, marginTop: 1 }} />
            <span style={{ fontSize: 12, color: "#4A6480" }}>
              Only superusers can create, modify, or delete staff accounts.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
