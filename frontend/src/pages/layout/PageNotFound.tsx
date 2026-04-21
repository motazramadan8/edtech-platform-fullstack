import { Link } from "react-router-dom";

export default function PageNotFound() {
  return (
    <div
      className="min-h-screen bg-chosen-blue grid-pattern flex flex-col items-center justify-center px-4 text-center"
      dir="rtl"
    >
      <h1 className="font-display font-black text-8xl text-gold mb-4">٤٠٤</h1>
      <p className="text-[#F2F2F2] text-2xl font-bold mb-2">
        الصفحة غير موجودة
      </p>
      <p className="text-[#9CCBE6]/60 mb-8">
        الصفحة التي تبحث عنها غير متاحة أو تم نقلها.
      </p>
      <Link to="/" className="btn-gold px-8 py-3 rounded-xl font-bold">
        العودة للرئيسية
      </Link>
    </div>
  );
}
