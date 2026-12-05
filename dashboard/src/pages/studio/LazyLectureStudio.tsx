import { lazy, Suspense } from "react";
import { FeatureRoute } from "@/components/FeatureRoute";
import { RequireArea } from "@/components/RequireArea";

// The studio is its own chunk (hls.js included), loaded only when its route opens.
const LectureStudioPage = lazy(() => import("./LectureStudioPage"));

export function LazyLectureStudio() {
  return <Suspense fallback={null}><LectureStudioPage /></Suspense>;
}

/** The studio route: only while `lecture_studio` is on (otherwise back to the overview), and only for library staff.
 *  Every studio API also answers 404 while the flag is off (backend interactive/studio_views.py). */
export function StudioRoute() {
  return <FeatureRoute feature="lecture_studio"><RequireArea area="library"><LazyLectureStudio /></RequireArea></FeatureRoute>;
}
