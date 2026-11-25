import { useEffect, useState } from "react";

/**
 * Login lockout countdown. After too many wrong passwords the API answers 429 with
 * `retry_after` (exact seconds left). We remember the end time per phone number (it survives a
 * page refresh) and tick every second so the user sees the real time remaining.
 */
const KEY = "login_locked_until";
type Lock = { until: number; phone: string };

function read(): Lock | null {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Lock) : null;
  } catch {
    return null;
  }
}

export function useLoginLock(phone: string) {
  const [lockState, setLockState] = useState<Lock | null>(read);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!lockState) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= lockState.until) window.clearInterval(id);
    }, 1000);
    return () => window.clearInterval(id);
  }, [lockState]);

  // The server locks per phone number: a different number is not blocked.
  const active = !!lockState && lockState.phone === phone && lockState.until > now;
  const seconds = active ? Math.ceil((lockState!.until - now) / 1000) : 0;

  function lock(retryAfterSeconds: number, forPhone: string) {
    const next = { until: Date.now() + Math.max(1, retryAfterSeconds) * 1000, phone: forPhone };
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
    setNow(Date.now());
    setLockState(next);
  }

  return { seconds, lock };
}

/** 3599 → "59:59", 3725 → "1:02:05" */
export function formatCountdown(total: number): string {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** retry_after from a 429 login response (body field, falling back to a safe default). */
export function retryAfterOf(err: unknown): number | null {
  const e = err as { status?: number | string; data?: { code?: string; retry_after?: number } } | undefined;
  if (e?.status !== 429) return null;
  return typeof e.data?.retry_after === "number" ? e.data.retry_after : 60;
}
