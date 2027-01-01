import { Fragment, useMemo } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BRAND } from "@client/brand";
import { currentLanguage } from "@/i18n";
import { useContact } from "@/lib/contact";
import LegalLayout from "@/pages/legal/LegalLayout";
import { ContactList, LegalSection as Section } from "@/pages/legal/LegalSection";
import {
  formatEffectiveDate, legalSource, legalVars, parseLegal, type Inline, type LegalDoc,
} from "@/legal/document";

function InlineText({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((part, i) =>
        !("href" in part) ? (
          <Fragment key={i}>{part.text}</Fragment>
        ) : part.href.startsWith("/") ? (
          <Link key={i} to={part.href} className="underline hover:text-gold">{part.text}</Link>
        ) : (
          <a key={i} href={part.href} className="underline hover:text-gold" rel="noopener noreferrer">{part.text}</a>
        ),
      )}
    </>
  );
}

/**
 * One legal page (terms, privacy, return policy) from its Markdown text (src/legal/document.ts): the client's own
 * text when it ships one, else the core's generic template, with the client's values filled in. Arabic is the
 * reference text; English follows the UI language.
 */
export default function LegalDocumentPage({ doc }: { doc: LegalDoc }) {
  useTranslation(); // re-render on a language switch
  const lang = currentLanguage();
  const contact = useContact();
  const { phone, email, address } = contact;
  const parsed = useMemo(() => parseLegal(legalSource(doc, lang), legalVars(lang, { phone, email, address })), [doc, lang, phone, email, address]);
  const labels = lang === "en"
    ? { phone: "Phone:", email: "Email:", address: "Address:" }
    : { phone: "الهاتف:", email: "البريد الإلكتروني:", address: "العنوان:" };

  return (
    <LegalLayout title={parsed.title} updatedAt={formatEffectiveDate(BRAND.legal.effectiveDate, lang)}>
      {parsed.sections.map((section, i) => {
        const body = section.blocks.map((block, j) =>
          block.kind === "p" ? (
            <p key={j}><InlineText parts={block.content} /></p>
          ) : block.kind === "ul" ? (
            <ul key={j} className="list-disc ps-5 space-y-1">
              {block.items.map((item, k) => <li key={k}><InlineText parts={item} /></li>)}
            </ul>
          ) : (
            <ContactList key={j} contact={contact} labels={labels} />
          ),
        );
        return section.title
          ? <Section key={i} title={section.title}>{body}</Section>
          : <div key={i} className="space-y-2">{body}</div>;
      })}
    </LegalLayout>
  );
}
