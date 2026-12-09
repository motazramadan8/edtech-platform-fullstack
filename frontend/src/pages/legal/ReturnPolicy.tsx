import LegalDocumentPage from "@/pages/legal/LegalDocumentPage";

/** Return and refund policy: the text lives in src/legal/templates/return-policy.<lang>.md, or the client's own clients/<slug>/legal/. */
export default function ReturnPolicy() {
  return <LegalDocumentPage doc="return-policy" />;
}
