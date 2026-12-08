/* Server choice fields show in the UI language, whatever fixed-language text the server sent. */
import { afterEach, describe, expect, it } from "vitest";
import i18n from "@/i18n";
import { enrollmentSourceLabel, paymentMethodLabel } from "./displayLabels";

afterEach(async () => { await i18n.changeLanguage("en"); });

describe("paymentMethodLabel", () => {
  it("uses the UI language for every known method", async () => {
    expect(paymentMethodLabel({ payment_method: "INSTAPAY", payment_method_display: "انستا باي (تجريبي)" })).toBe("InstaPay");
    expect(paymentMethodLabel({ payment_method: "DUMMY_WALLET", payment_method_display: "x" })).toBe("Mobile wallet");
    await i18n.changeLanguage("ar");
    expect(paymentMethodLabel({ payment_method: "DUMMY_CARD", payment_method_display: "Card" })).toBe("بطاقة بنكية");
    expect(paymentMethodLabel({ payment_method: "INSTAPAY", payment_method_display: "InstaPay" })).toBe("انستا باي");
  });
  it("keeps the server's text for an unknown method", () => {
    expect(paymentMethodLabel({ payment_method: "FAWRY", payment_method_display: "Fawry" })).toBe("Fawry");
  });
});

describe("enrollmentSourceLabel", () => {
  it("uses the UI language for every known source", async () => {
    expect(enrollmentSourceLabel({ source: "ADMIN", source_display: "منح إداري" })).toBe("Admin grant");
    expect(enrollmentSourceLabel({ source: "PURCHASE", source_display: "شراء" })).toBe("Purchase");
    await i18n.changeLanguage("ar");
    expect(enrollmentSourceLabel({ source: "FREE", source_display: "Free" })).toBe("مجاني");
    expect(enrollmentSourceLabel({ source: "ADMIN", source_display: "Admin grant" })).toBe("منح إداري");
  });
  it("keeps the server's text for an unknown source", () => {
    expect(enrollmentSourceLabel({ source: "GIFT", source_display: "Gift" })).toBe("Gift");
  });
});
