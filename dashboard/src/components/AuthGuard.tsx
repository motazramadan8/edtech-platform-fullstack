import { Navigate } from "react-router-dom";
import { useAppSelector } from "@/store/hooks";

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { accessToken } = useAppSelector((s) => s.auth);
  if (!accessToken) return <Navigate to="/login" replace />;
  return <>{children}</>;
}
