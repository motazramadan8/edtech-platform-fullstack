import { lazy, Suspense } from "react";

// The studio is its own chunk (hls.js included), loaded only when its route opens.
const LectureStudioPage = lazy(() => import("./LectureStudioPage"));

export function LazyLectureStudio() {
  return <Suspense fallback={null}><LectureStudioPage /></Suspense>;
}
