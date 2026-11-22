import { useGetStaffMeQuery } from "@/services/authApi";

/** UI hint only — the server enforces every permission (core.permissions.StaffPermission). */
export function useCan(perm: string): boolean {
  const { data } = useGetStaffMeQuery();
  if (!data) return false;
  return data.is_superuser || data.permissions.includes("*") || data.permissions.includes(perm);
}
