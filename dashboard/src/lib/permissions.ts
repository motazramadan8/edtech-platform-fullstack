import { useGetStaffMeQuery } from "@/services/authApi";
import { canAccess, hasPerm, AREAS, type Area } from "@/lib/access";

/** The signed-in staff user's effective permissions (UI hints only — the server enforces). */
export function usePermissions() {
  const { data: me, isLoading, error } = useGetStaffMeQuery();
  return {
    me,
    isLoading,
    error,
    can: (perm: string) => hasPerm(me, perm),
    canAny: (...perms: string[]) => perms.some((p) => hasPerm(me, p)),
    canArea: (area: Area) => canAccess(me, AREAS[area]),
  };
}

export function useCan(perm: string): boolean {
  return usePermissions().can(perm);
}
