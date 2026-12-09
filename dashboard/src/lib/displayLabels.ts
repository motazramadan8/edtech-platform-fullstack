/**
 * Labels for server choice fields in the UI language. The server's *_display text is one fixed language (Arabic), so
 * the English UI showed Arabic and test fixtures could leak English into Arabic screens. An unknown code keeps the
 * server's text. (Order status: orderStatusLabel in pages/orders/useOrdersList.ts.)
 */
import { t } from "@/i18n";

const PAYMENT_METHODS = new Set(["DUMMY_CARD", "DUMMY_WALLET", "INSTAPAY"]);
const ENROLLMENT_SOURCES = new Set(["PURCHASE", "FREE", "ADMIN"]);

export function paymentMethodLabel(o: { payment_method: string; payment_method_display?: string }): string {
  return PAYMENT_METHODS.has(o.payment_method) ? t(`orders.paymentMethod.${o.payment_method}`)
    : o.payment_method_display || o.payment_method;
}

export function enrollmentSourceLabel(e: { source: string; source_display?: string }): string {
  return ENROLLMENT_SOURCES.has(e.source) ? t(`courseBuilderV2.enrollmentSource.${e.source}`) : e.source_display || e.source;
}
