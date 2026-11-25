import { describe, expect, it } from "vitest";
import { normalizePhone, validateStaffField } from "./staffValidation";

describe("normalizePhone", () => {
  it("handles Arabic digits, separators and country prefixes", () => {
    expect(normalizePhone("٠١٠١٢٣٤٥٦٧٨")).toBe("01012345678");
    expect(normalizePhone("+20 101 234 5678")).toBe("01012345678");
    expect(normalizePhone("0020-1012345678")).toBe("01012345678");
    expect(normalizePhone("\u202a+20 10 1234 5678\u202c")).toBe("01012345678");
    expect(normalizePhone("1012345678")).toBe("01012345678");
    expect(normalizePhone("+20 (0) 10 1234 5678")).toBe("01012345678");
  });
});

describe("validateStaffField", () => {
  const creating = { creating: true };
  it("phone: required, then format, then valid", () => {
    expect(validateStaffField("phone_number", "", creating)).toMatch(/required/);
    expect(validateStaffField("phone_number", "0101", creating)).toMatch(/11 digits/);
    expect(validateStaffField("phone_number", "01012345678", creating)).toBeNull();
  });
  it("password: message tracks the current value (no stale error)", () => {
    expect(validateStaffField("password", "abc", creating)).toMatch(/5 more/);
    expect(validateStaffField("password", "abcdefg", creating)).toMatch(/1 more/);
    expect(validateStaffField("password", "12345678", creating)).toMatch(/only numbers/);
    expect(validateStaffField("password", "abcd1234", creating)).toBeNull();
  });
  it("password is not checked when editing an existing user", () => {
    expect(validateStaffField("password", "", { creating: false })).toBeNull();
  });
});
