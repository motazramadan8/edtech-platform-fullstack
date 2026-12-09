/**
 * Multipart upload with progress (fetch/RTK Query cannot report upload progress).
 * Rejects with { status, data } like RTK Query so apiErrorMessage() works unchanged.
 */
import { store } from "@/store";
import { t } from "@/i18n";

const API_URL = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:8000";

export function uploadWithProgress(
  path: string, method: "POST" | "PATCH", body: FormData, onProgress: (pct: number) => void,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(method, `${API_URL}/api/${path}`);
    const token = store.getState().auth.accessToken;
    if (token) xhr.setRequestHeader("Authorization", `Bearer ${token}`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => {
      let data: unknown = xhr.responseText;
      try { data = JSON.parse(xhr.responseText); } catch { /* non-JSON error page */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else reject({ status: xhr.status, data: xhr.status === 401 ? { detail: t("upload.sessionExpired") } : xhr.status === 413 ? { detail: t("upload.tooLarge") } : data });
    };
    xhr.onerror = () => reject({ status: "FETCH_ERROR", data: { detail: t("upload.failed") } });
    xhr.send(body);
  });
}
