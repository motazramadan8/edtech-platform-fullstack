import { Link } from "react-router-dom";
import { ThemeToggle } from "@/components/ThemeToggle";
import { LanguageToggle } from "@/components/LanguageToggle";
import { useTranslation } from "react-i18next";
import { usePublicUiV2 } from "@/lib/publicUiVersion";
import { PageNotFoundV2 } from "./v2/PageNotFoundV2";
import { hasSession as signedIn } from '@/lib/authSession'

/** Where "home" is for the current visitor (avoids bouncing through the landing-page redirect). */
function homePath(): string {
  try {
    if (!signedIn()) return "/";
    if (localStorage.getItem("pendingApproval") === "true") return "/pending-approval";
    return localStorage.getItem("userType") === "PARENT" ? "/parent-dashboard" : "/dashboard";
  } catch {
    return "/";
  }
}

function PageNotFoundV1() {
  const { t } = useTranslation();
  return (
    <div
      className="gold-adaptive min-h-screen bg-background grid-pattern flex flex-col items-center justify-center px-4 text-center relative"
    >
      <div className="absolute top-4 end-4 flex gap-2">
        <LanguageToggle />
        <ThemeToggle />
      </div>
      <h1 className="font-display font-black text-8xl text-gold mb-4">{t('notFound.code')}</h1>
      <p className="text-foreground text-2xl font-bold mb-2">{t('notFound.title')}</p>
      <p className="text-muted-foreground mb-8">{t('notFound.body')}</p>
      {/* The link keeps a fixed hit area; only the inner label lifts on hover (.btn-gold:hover),
          so the button can't slide out from under the cursor and swallow the click. */}
      <Link to={homePath()} replace className="inline-block rounded-full focus-visible:outline-2 focus-visible:outline-gold">
        <span className="btn-gold inline-block px-8 py-3 rounded-xl font-bold">{t('common.backHome')}</span>
      </Link>
    </div>
  );
}

/** ui_v2 picks the redesigned screen (docs/design/redesign.md §6.2); otherwise the current one, unchanged. */
export default function PageNotFound() {
  const v2 = usePublicUiV2();
  return v2 ? <PageNotFoundV2 home={homePath()} /> : <PageNotFoundV1 />;
}
