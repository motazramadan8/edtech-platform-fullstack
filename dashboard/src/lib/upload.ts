/**
 * Multipart upload with progress (fetch/RTK Query cannot report upload progress).
 * Rejects with { status, data } like RTK Query so apiErrorMessage() works unchanged.
 */
import { store } from "@/store";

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
      else reject({ status: xhr.status, data: xhr.status === 401 ? { detail: "Your session expired — reload the page and try again." } : xhr.status === 413 ? { detail: "The file is larger than the server allows." } : data });
    };
    xhr.onerror = () => reject({ status: "FETCH_ERROR", data: { detail: "Upload failed — check your connection and try again." } });
    xhr.send(body);
  });
}
