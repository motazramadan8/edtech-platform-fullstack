/** Generic, config-driven landing page for new clients (replace with a bespoke one when needed). */
import { Link, Navigate } from "react-router-dom";
import { LegalLinks } from "@/components/common/LegalLinks";
import { PoweredByKhatwa } from "@/components/common/PoweredByKhatwa";
import { SocialLinks } from "@/components/common/SocialLinks";
import { useContact } from "@/lib/contact";
import { BRAND } from "@client/brand";
import { displayName } from "../brand.types";

export default function Landing() {
  const { whatsappUrl } = useContact();
  if (localStorage.getItem("refreshToken") && localStorage.getItem("pendingApproval") !== "true") {
    return <Navigate to="/dashboard" replace />;
  }
  return (
    <main dir={BRAND.meta.dir} className="min-h-screen flex flex-col items-center justify-center gap-6 px-6 text-center bg-background text-foreground">
      <img src={BRAND.assets.iconmark} alt={displayName(BRAND)} className="h-20 w-20 object-contain" />
      <h1 className="text-3xl font-bold">
        {BRAND.name.primary} <span className="text-gold">{BRAND.name.accent}</span>
      </h1>
      <p className="max-w-xl text-muted-foreground">{BRAND.meta.description}</p>
      <div className="flex gap-3">
        <Link to="/register" className="px-6 py-3 rounded-xl bg-atlantic text-white font-bold">إنشاء حساب</Link>
        <Link to="/login" className="px-6 py-3 rounded-xl border border-border font-bold">تسجيل الدخول</Link>
      </div>
      <footer className="text-xs text-muted-foreground mt-10">
        {whatsappUrl && <a className="block" href={whatsappUrl}>واتساب</a>}
        <SocialLinks />
        <LegalLinks className="my-2" />
        <div>© {BRAND.copy.rightsYear} {BRAND.legalName}</div>
        {/* the platform signature: on by default, hidden per client by the signed powered_by_khatwa switch */}
        <div className="mt-3 flex justify-center"><PoweredByKhatwa /></div>
      </footer>
    </main>
  );
}
