import { useTranslation } from "react-i18next";
import { SITE_CONFIG } from "@/constants/siteConfig";
import LegalLayout from "@/pages/legal/LegalLayout";
import { ContactList, LegalSection as Section } from "@/pages/legal/LegalSection";

/** Terms and conditions — Arabic is the reference text; the English version is a faithful translation. */
export default function TermsAndConditions() {
  const { i18n } = useTranslation();
  const { brandName, legalName, phone, email, address } = SITE_CONFIG;

  if (i18n.language === "en") {
    return (
      <LegalLayout title="Terms and Conditions" updatedAt="July 2026">
        <Section title="1. Introduction">
          <p>
            This page sets out the terms and conditions that govern your use of the {brandName} platform
            ({legalName}). By using or registering on the platform you agree to be bound by these terms in full.
            If you do not agree with any part of them, please do not use the platform.
          </p>
        </Section>
        <Section title="2. Registration and account">
          <p>
            You must provide true and accurate information when registering. You are responsible for keeping your
            login details confidential and for all activity carried out through your account. New accounts are
            subject to approval by the administration before activation.
          </p>
        </Section>
        <Section title="3. Subscriptions and payments">
          <p>
            Platform content (lessons, lectures, files and tests) is provided in return for a paid subscription
            settled electronically through approved payment gateways. Prices are shown in Egyptian pounds and include
            all fees announced at the time of payment unless stated otherwise.
          </p>
          <p>
            A subscription grants you personal, non-transferable access to the content for the duration of the
            subscription. Login details may not be shared with others.
          </p>
        </Section>
        <Section title="4. Intellectual property">
          <p>
            All content on the platform — text, videos, files and designs — is the exclusive property of {brandName}.
            Copying, republishing or distributing any part of the content without prior written permission is
            prohibited.
          </p>
        </Section>
        <Section title="5. User conduct">
          <p>
            Using the platform for any unlawful purpose, attempting unauthorised access to its systems, or abusing any
            user or staff member is prohibited. The administration reserves the right to suspend or cancel any account
            that breaches these terms.
          </p>
        </Section>
        <Section title="6. Limitation of liability">
          <p>
            Reasonable efforts are made to keep the service available and stable, but uninterrupted service cannot be
            fully guaranteed. {brandName} is not liable for any indirect damages arising from the use of, or inability
            to use, the platform.
          </p>
        </Section>
        <Section title="7. Changes to these terms">
          <p>
            These terms may be updated from time to time; any change will be published on this page together with the
            date of the last update. Continuing to use the platform after changes are published constitutes acceptance
            of them.
          </p>
        </Section>
        <Section title="8. Governing law">
          <p>These terms are governed by and construed in accordance with the laws of the Arab Republic of Egypt.</p>
        </Section>
        <Section title="9. Contact us">
          <p>For any question about these terms, you can reach us via:</p>
          <ContactList phone={phone} email={email} address={address} labels={{ phone: "Phone:", email: "Email:", address: "Address:" }} />
        </Section>
      </LegalLayout>
    );
  }

  return (
    <LegalLayout title="الشروط والأحكام" updatedAt="يوليو ٢٠٢٦">
      <Section title="١. مقدمة">
        <p>
          توضح هذه الصفحة الشروط والأحكام التي تحكم استخدامك لمنصة {brandName}{" "}
          ({legalName}). باستخدامك للمنصة أو التسجيل بها، فإنك توافق على
          الالتزام بهذه الشروط بالكامل. إذا كنت لا توافق على أي جزء منها، يرجى عدم
          استخدام المنصة.
        </p>
      </Section>
      <Section title="٢. التسجيل والحساب">
        <p>
          يجب تقديم بيانات صحيحة ودقيقة عند التسجيل. أنت المسؤول عن الحفاظ على سرية
          بيانات الدخول الخاصة بحسابك، وعن جميع الأنشطة التي تتم من خلاله. تخضع الحسابات
          الجديدة لموافقة الإدارة قبل التفعيل.
        </p>
      </Section>
      <Section title="٣. الاشتراكات والمدفوعات">
        <p>
          يتم توفير محتوى المنصة (الدروس، المحاضرات، الملفات، والاختبارات) مقابل اشتراك
          مدفوع يُسدَّد إلكترونيًا عبر بوابات الدفع المعتمدة. تُعرض الأسعار بالجنيه
          المصري وتشمل جميع الرسوم المعلنة وقت الدفع ما لم يُذكر خلاف ذلك.
        </p>
        <p>
          يمنحك الاشتراك حق الوصول الشخصي وغير القابل للتحويل للمحتوى طوال مدة
          الاشتراك، ولا يجوز مشاركة بيانات الدخول مع الغير.
        </p>
      </Section>
      <Section title="٤. حقوق الملكية الفكرية">
        <p>
          جميع المحتويات المتاحة على المنصة من نصوص وفيديوهات وملفات وتصاميم هي ملك
          حصري لـ {brandName}. يُحظر نسخ أو إعادة نشر أو توزيع أي جزء من
          المحتوى دون إذن كتابي مسبق.
        </p>
      </Section>
      <Section title="٥. سلوك المستخدم">
        <p>
          يُحظر استخدام المنصة في أي غرض غير قانوني، أو محاولة الوصول غير المصرح به
          لأنظمتها، أو الإساءة لأي مستخدم أو طاقم العمل. تحتفظ الإدارة بالحق في تعليق
          أو إلغاء أي حساب يخالف هذه الشروط.
        </p>
      </Section>
      <Section title="٦. حدود المسؤولية">
        <p>
          تُبذل جهود معقولة لضمان استمرارية واستقرار الخدمة، إلا أنه لا يمكن ضمان عدم
          انقطاعها بشكل كامل. لا تتحمل {brandName} مسؤولية أي أضرار غير
          مباشرة ناتجة عن استخدام أو تعذر استخدام المنصة.
        </p>
      </Section>
      <Section title="٧. التعديلات على الشروط">
        <p>
          يجوز تحديث هذه الشروط من وقت لآخر، وسيتم نشر أي تعديل على هذه الصفحة مع تاريخ
          آخر تحديث. استمرارك في استخدام المنصة بعد نشر التعديلات يُعد موافقة عليها.
        </p>
      </Section>
      <Section title="٨. القانون الحاكم">
        <p>تخضع هذه الشروط وتُفسَّر وفقًا لقوانين جمهورية مصر العربية.</p>
      </Section>
      <Section title="٩. التواصل معنا">
        <p>لأي استفسار بخصوص هذه الشروط، يمكنكم التواصل معنا عبر:</p>
        <ContactList phone={phone} email={email} address={address} labels={{ phone: "الهاتف:", email: "البريد الإلكتروني:", address: "العنوان:" }} />
      </Section>
    </LegalLayout>
  );
}
