import { Link } from "react-router-dom";
import { ThemeToggle } from "@/components/ThemeToggle";

/** Where "home" is for the current visitor (avoids bouncing through the landing-page redirect). */
function homePath(): string {
  try {
    if (!localStorage.getItem("refreshToken")) return "/";
    if (localStorage.getItem("pendingApproval") === "true") return "/pending-approval";
    return localStorage.getItem("userType") === "PARENT" ? "/parent-dashboard" : "/dashboard";
  } catch {
    return "/";
  }
}

export default function PageNotFound() {
  return (
    <div
      className="gold-adaptive min-h-screen bg-background grid-pattern flex flex-col items-center justify-center px-4 text-center relative"
      dir="rtl"
    >
      <div className="absolute top-4 left-4">
        <ThemeToggle />
      </div>
      <h1 className="font-display font-black text-8xl text-gold mb-4">٤٠٤</h1>
      <p className="text-foreground text-2xl font-bold mb-2">الصفحة غير موجودة</p>
      <p className="text-muted-foreground mb-8">الصفحة التي تبحث عنها غير متاحة أو تم نقلها.</p>
      {/* The link keeps a fixed hit area; only the inner label lifts on hover (.btn-gold:hover),
          so the button can't slide out from under the cursor and swallow the click. */}
      <Link to={homePath()} replace className="inline-block rounded-full focus-visible:outline-2 focus-visible:outline-gold">
        <span className="btn-gold inline-block px-8 py-3 rounded-xl font-bold">العودة للرئيسية</span>
      </Link>
    </div>
  );
}
