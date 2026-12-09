import LegalDocumentPage from "@/pages/legal/LegalDocumentPage";

/** Terms and conditions: the text lives in src/legal/templates/terms.<lang>.md, or the client's own clients/<slug>/legal/. */
export default function TermsAndConditions() {
  return <LegalDocumentPage doc="terms" />;
}
