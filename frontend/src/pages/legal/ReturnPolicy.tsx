import { useTranslation } from "react-i18next";
import { SITE_CONFIG } from "@/constants/siteConfig";
import LegalLayout from "@/pages/legal/LegalLayout";
import { ContactList, LegalSection as Section } from "@/pages/legal/LegalSection";

/** Return & refund policy — Arabic is the reference text; the English version is a faithful translation. */
export default function ReturnPolicy() {
  const { i18n } = useTranslation();
  const { brandName, phone, email, address } = SITE_CONFIG;

  if (i18n.language === "en") {
    return (
      <LegalLayout title="Return and Refund Policy" updatedAt="July 2026">
        <Section title="1. Nature of the service">
          <p>
            {brandName} subscriptions are a digital product (educational content, videos, lectures and tests) made
            available as soon as the account is activated. Because the content is digital, the return policy differs
            from that of physical products.
          </p>
        </Section>
        <Section title="2. Right to a refund">
          <p>
            You may request a full refund of the subscription within 7 days of payment, provided that the course
            content has not been accessed or used in any way during that period.
          </p>
          <p>
            If any part of the content has been accessed (watching a lecture, opening a file or taking a test), the
            subscription is not eligible for a full refund, and partial refunds are considered case by case.
          </p>
        </Section>
        <Section title="3. Non-refundable cases">
          <ul className="list-disc ps-5 space-y-1">
            <li>Subscriptions whose content has been used entirely or mostly.</li>
            <li>Errors caused by incorrect payment or contact details entered by the user.</li>
            <li>Account suspension due to a breach of the terms and conditions.</li>
          </ul>
        </Section>
        <Section title="4. How to request a refund">
          <p>
            To request a refund, contact us by email or phone (details below), stating the phone number the account is
            registered with, the payment date and the reason for the request.
          </p>
        </Section>
        <Section title="5. Processing time">
          <p>
            Refund requests are reviewed and answered within 3 to 5 working days. If approved, the amount is returned to
            the original payment method within 7 to 14 working days, depending on the bank or payment gateway.
          </p>
        </Section>
        <Section title="6. Contact us">
          <p>For refund requests or any payment question:</p>
          <ContactList phone={phone} email={email} address={address} labels={{ phone: "Phone:", email: "Email:", address: "Address:" }} />
        </Section>
      </LegalLayout>
    );
  }

  return (
    <LegalLayout title="سياسة الاسترجاع والاسترداد" updatedAt="يوليو ٢٠٢٦">
      <Section title="١. طبيعة الخدمة">
        <p>
          اشتراكات {brandName} هي منتج رقمي (محتوى تعليمي وفيديوهات
          ومحاضرات واختبارات) يُتاح فور تفعيل الحساب. نظرًا لطبيعة المحتوى الرقمي،
          تختلف سياسة الاسترجاع عن سياسة استرجاع المنتجات المادية.
        </p>
      </Section>
      <Section title="٢. الحق في الاسترجاع">
        <p>
          يحق لك طلب استرداد كامل قيمة الاشتراك خلال ٧ أيام من تاريخ الدفع، بشرط عدم
          الدخول إلى محتوى الدورة أو استخدامه بأي شكل خلال هذه الفترة.
        </p>
        <p>
          في حال تم الوصول إلى أي جزء من المحتوى (مشاهدة محاضرة، فتح ملف، أو أداء
          اختبار)، لا يكون الاشتراك مؤهلاً للاسترداد الكامل، ويُنظر في كل حالة
          استرداد جزئي على حدة.
        </p>
      </Section>
      <Section title="٣. حالات لا تخضع للاسترجاع">
        <ul className="list-disc ps-5 space-y-1">
          <li>الاشتراكات التي تم استخدام محتواها بالكامل أو معظمه.</li>
          <li>الأخطاء الناتجة عن إدخال بيانات دفع أو تواصل غير صحيحة من المستخدم.</li>
          <li>تعليق الحساب بسبب مخالفة الشروط والأحكام.</li>
        </ul>
      </Section>
      <Section title="٤. كيفية طلب الاسترجاع">
        <p>
          لتقديم طلب استرداد، يرجى التواصل معنا عبر البريد الإلكتروني أو الهاتف
          الموضحين أدناه، مع ذكر رقم الهاتف المسجل به الحساب وتاريخ عملية الدفع وسبب
          الطلب.
        </p>
      </Section>
      <Section title="٥. مدة معالجة الطلب">
        <p>
          تتم مراجعة طلبات الاسترداد والرد عليها خلال ٣ إلى ٥ أيام عمل. في حال
          الموافقة، تتم إعادة المبلغ إلى نفس وسيلة الدفع المستخدمة خلال ٧ إلى ١٤ يوم
          عمل، حسب سياسة البنك أو بوابة الدفع.
        </p>
      </Section>
      <Section title="٦. التواصل معنا">
        <p>لطلبات الاسترجاع أو أي استفسار بخصوص المدفوعات:</p>
        <ContactList phone={phone} email={email} address={address} labels={{ phone: "الهاتف:", email: "البريد الإلكتروني:", address: "العنوان:" }} />
      </Section>
    </LegalLayout>
  );
}
