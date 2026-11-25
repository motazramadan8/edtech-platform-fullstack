/** Client-side validation for the staff user form (Staff page). */

/** Mirror of backend `core.phone.normalize_phone` (Egypt): keeps digits only (Arabic / Persian /
 *  full-width digits converted; spaces, dashes and invisible bidi marks dropped), then maps
 *  +20 / 0020 / 20 / missing-leading-zero variants to 01XXXXXXXXX. */
export function normalizePhone(value: string): string {
  const digits = (value ?? "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[０-９]/g, (d) => String(d.charCodeAt(0) - 0xff10))
    .replace(/＋/g, "+")
    .replace(/[^0-9+]/g, "");
  const plus = digits.startsWith("+");
  const raw = digits.replace(/\+/g, "");
  let local = raw;
  if (local.startsWith("0020")) local = local.slice(4);
  else if (local.startsWith("20") && (plus || local.length === 12 || local.length === 13)) local = local.slice(2);
  else if (plus) return "+" + raw;
  const national = local.replace(/^0+/, "");
  if (national.length === 10 && national.startsWith("1")) return "0" + national;
  return local;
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
