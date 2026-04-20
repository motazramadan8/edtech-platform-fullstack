import GooeyNav from '../reactbits/GooeyNav/GooeyNav';

const navItems = [
  { label: 'الرئيسية', href: '#hero' },
  { label: 'المهارات', href: '#skills' },
  { label: 'لماذا نحن', href: '#why-us' },
  { label: 'الصفوف', href: '#grades' },
  { label: 'سجل الآن', href: '#cta' },
];

export default function Navbar() {
  return (
    <header className="fixed top-0 left-0 right-0 z-50 flex items-center justify-between px-6 py-4 bg-[#021732]/90 backdrop-blur-md border-b border-[#194E6B]/40 overflow-hidden">
      <div className="flex items-center gap-3">
        <img src="/logos/iconmark.png" alt="Captain English" className="h-9 w-9 object-contain" />
        <span className="font-display font-bold text-base hidden sm:block text-[#F2F2F2]">
          Captain <span className="text-gold">English</span>
        </span>
      </div>

      <div className="flex-1 flex justify-center">
        <GooeyNav
          items={navItems}
          initialActiveIndex={0}
          animationTime={600}
          particleCount={12}
          colors={[1, 2, 3, 1, 2, 3, 1, 4]}
        />
      </div>

      <div className="flex items-center gap-3">
        <a
          href="/login"
          className="text-[#9CCBE6]/70 hover:text-[#9CCBE6] transition-colors text-sm font-medium hidden sm:block"
        >
          تسجيل الدخول
        </a>
        <a
          href="/register"
          className="btn-gold px-4 py-2 text-sm font-bold inline-block"
        >
          انضم الآن
        </a>
      </div>
    </header>
  );
}
