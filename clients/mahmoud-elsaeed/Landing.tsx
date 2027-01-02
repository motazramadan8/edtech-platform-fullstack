// The editorial landing (clients/_editorial-landing/) with this client's landing.json.
import { EditorialLanding } from "../_editorial-landing/EditorialLanding";
import content from "./landing.json";

export default function Landing() {
  return <EditorialLanding content={content} />;
}
