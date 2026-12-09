import LegalDocumentPage from "@/pages/legal/LegalDocumentPage";

/** Privacy policy: the text lives in src/legal/templates/privacy.<lang>.md, or the client's own clients/<slug>/legal/. */
export default function PrivacyPolicy() {
  return <LegalDocumentPage doc="privacy" />;
}
