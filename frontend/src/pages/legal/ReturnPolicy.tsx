import { SITE_CONFIG } from "@/constants/siteConfig";
import LegalLayout from "@/pages/legal/LegalLayout";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2
        className="font-display font-bold text-lg sm:text-xl mb-2"
        style={{ color: "var(--lp-text-h)" }}
      >
        {title}
      </h2>
      <div className="space-y-2">{children}</div>
    </section>
  );
}

export default function ReturnPolicy() {
  return (
    <LegalLayout title="سياسة الاسترجاع والاسترداد" updatedAt="يوليو ٢٠٢٦">
      <Section title="١. طبيعة الخدمة">
        <p>
          اشتراكات {SITE_CONFIG.brandName} هي منتج رقمي (محتوى تعليمي وفيديوهات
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
        <ul className="list-disc pr-5 space-y-1">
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
        <ul className="list-disc pr-5 space-y-1">
          <li>الهاتف: {SITE_CONFIG.phone}</li>
          <li>البريد الإلكتروني: {SITE_CONFIG.email}</li>
          <li>العنوان: {SITE_CONFIG.address}</li>
        </ul>
      </Section>
    </LegalLayout>
  );
}
