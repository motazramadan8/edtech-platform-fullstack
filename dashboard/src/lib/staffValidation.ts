/** Client-side validation for the staff user form (Staff page). */

/** Mirror of backend `core.phone.normalize_phone` (Egypt): Arabic digits, separators, +20 / 0020 prefixes. */
export function normalizePhone(value: string): string {
  let p = value
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s\-().\u200e\u200f]/g, "")
    .trim();
  if (p.startsWith("+20")) p = "0" + p.slice(3);
  else if (p.startsWith("0020")) p = "0" + p.slice(4);
  else if (p.startsWith("20") && p.length === 12) p = "0" + p.slice(2);
  return p;
}

export type StaffField = "full_name" | "phone_number" | "password";

/** Client-side rules for the staff form (the server re-checks everything). `null` = valid. */
export function validateStaffField(field: StaffField, value: string, opts: { creating: boolean }): string | null {
  switch (field) {
    case "full_name":
      return value.trim().length > 150 ? "Name is too long (max 150 characters)." : null;
    case "phone_number": {
      if (!value.trim()) return "Phone number is required.";
      return /^01[0-9]{9}$/.test(normalizePhone(value)) ? null : "Enter a valid mobile number: 11 digits starting with 01.";
    }
    case "password":
      if (!opts.creating) return null;
      if (!value) return "Password is required (use Generate for a strong one).";
      if (value.length < 8) return `At least 8 characters (${8 - value.length} more).`;
      if (/^\d+$/.test(value)) return "Password can't be only numbers.";
      return null;
  }
}
