export default function Footer() {
  return (
    <footer className="bg-[#010d1c] py-14 px-4 relative">
      {/* Gold top rule */}
      <div className="absolute top-0 left-0 right-0 h-px"
        style={{ background: 'linear-gradient(90deg, transparent 5%, rgba(201,146,42,0.3) 50%, transparent 95%)' }}
      />

      <div className="max-w-6xl mx-auto">
        {/* Main footer content */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-8 mb-10">
          {/* Brand */}
          <div className="flex items-center gap-4">
            <img src="/logos/iconmark.png" alt="Captain English" className="h-11 w-11 object-contain" />
            <div>
              <div className="font-display font-bold text-lg text-[#F2F2F2]">
                Captain <span className="text-gold">English</span>
              </div>
              <div className="text-[#9CCBE6]/45 text-xs mt-0.5">منصة الثانوية العامة الأولى في مصر</div>
            </div>
          </div>

          {/* Links */}
          <div className="flex gap-8 text-[#9CCBE6]/50 text-sm">
            {['من نحن', 'سياسة الخصوصية', 'تواصل معنا'].map((link) => (
              <a
                key={link}
                href="#"
                className="hover:text-[#E8B84B] transition-colors duration-200"
              >
                {link}
              </a>
            ))}
          </div>
        </div>

        {/* Gold divider */}
        <div className="h-px mb-8"
          style={{ background: 'linear-gradient(90deg, transparent, rgba(25,78,107,0.4), transparent)' }}
        />

        {/* Bottom row */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="text-[#9CCBE6]/30 text-xs">
            © 2025 Captain English. جميع الحقوق محفوظة.
          </div>
          <div className="flex items-center gap-2">
            <span className="w-1.5 h-1.5 rounded-full bg-[#C9922A]/60" />
            <span className="text-[#9CCBE6]/30 text-xs">صُنع بشغف لطلاب مصر</span>
          </div>
        </div>
      </div>
    </footer>
  );
}
