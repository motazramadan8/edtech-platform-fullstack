import { describe, expect, it } from "vitest";
import { AREAS, canAccess, isNoRoleError, type StaffMe } from "./access";

const me = (over: Partial<StaffMe>): StaffMe => ({
  id: 1, is_superuser: false, can_manage_staff: false, roles: ["Sales"], permissions: [], ...over,
});

describe("canAccess", () => {
  const sales = me({ permissions: ["payments.view_order", "courses.view_course"] });
  it("shows only the areas the role's permissions cover", () => {
    expect(canAccess(sales, AREAS.orders)).toBe(true);
    expect(canAccess(sales, AREAS.courses)).toBe(true);
    expect(canAccess(sales, AREAS.students)).toBe(false);
    expect(canAccess(sales, AREAS.settings)).toBe(false);
    expect(canAccess(sales, AREAS.staff)).toBe(false);
    expect(canAccess(sales, AREAS.overview)).toBe(true);
  });
  it("staff management needs can_manage_staff; superusers see everything", () => {
    expect(canAccess(me({ can_manage_staff: true }), AREAS.staff)).toBe(true);
    expect(canAccess(me({ is_superuser: true, permissions: ["*"] }), AREAS.settings)).toBe(true);
  });
  it("nothing before permissions are loaded", () => {
    expect(canAccess(undefined, AREAS.overview)).toBe(false);
  });
});

describe("isNoRoleError", () => {
  it("matches only the no_role 403", () => {
    expect(isNoRoleError({ status: 403, data: { code: "no_role" } })).toBe(true);
    expect(isNoRoleError({ status: 403, data: { detail: "x" } })).toBe(false);
  });
});
