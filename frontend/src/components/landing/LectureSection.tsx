import { useState } from 'react';
import Folder from '../reactbits/Folder/Folder';

const units = [
  {
    id: 'reading',
    label: 'Reading',
    labelAr: 'القراءة',
    color: '#194E6B',
    icon: '📖',
    count: '12 درس',
    items: [
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><span>🎥</span> فيديو الشرح</div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><span>📄</span> ملف PDF</div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><span>📝</span> الاختبار</div>,
    ],
  },
  {
    id: 'grammar',
    label: 'Grammar',
    labelAr: 'القواعد',
    color: '#377EA3',
    icon: '✏️',
    count: '18 درس',
    items: [
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><span>🎥</span> فيديو الشرح</div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><span>📄</span> ملف PDF</div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><span>📝</span> الاختبار</div>,
    ],
  },
  {
    id: 'writing',
    label: 'Writing',
    labelAr: 'الكتابة',
    color: '#C9922A',
    icon: '🖊️',
    count: '8 دروس',
    items: [
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><span>🎥</span> فيديو الشرح</div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><span>📄</span> ملف PDF</div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><span>📝</span> الاختبار</div>,
    ],
  },
  {
    id: 'vocabulary',
    label: 'Vocabulary',
    labelAr: 'المفردات',
    color: '#194E6B',
    icon: '🔤',
    count: '10 دروس',
    items: [
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><span>🎥</span> فيديو الشرح</div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><span>📄</span> ملف PDF</div>,
      <div className="flex items-center gap-2 text-[#021732] text-xs font-bold px-2"><span>📝</span> الاختبار</div>,
    ],
  },
];

const contentTypes = [
  { icon: '🎥', label: 'فيديو شرح', desc: 'شرح احترافي مصوّر' },
  { icon: '📄', label: 'ملف PDF', desc: 'ملخص منظم للدرس' },
  { icon: '📝', label: 'اختبار', desc: 'أسئلة على الدرس' },
  { icon: '✅', label: 'حل الأسئلة', desc: 'حل نموذجي كامل' },
];

export default function LectureSection() {
  const [openId, setOpenId] = useState<string | null>(null);

  const toggle = (id: string) => setOpenId(prev => (prev === id ? null : id));

  return (
    <section
      className="relative py-24 overflow-hidden"
      style={{ background: 'linear-gradient(180deg, #021732 0%, #071e38 50%, #021732 100%)' }}
    >
      {/* Gold top border */}
      <div
        className="absolute top-0 left-1/2 -translate-x-1/2 w-64 h-px"
        style={{ background: 'linear-gradient(90deg, transparent, #C9922A, transparent)' }}
      />

      <div className="max-w-6xl mx-auto px-4">
        <div className="text-center mb-16">
          <div className="section-badge mb-5 mx-auto w-fit">
            <span>🗂️</span>
            <span>محتوى المحاضرات</span>
          </div>
          <h2 className="text-3xl sm:text-5xl font-black text-[#F2F2F2] mb-4 leading-tight">
            كل درس فيه
            <span className="text-gold font-display italic"> كل حاجة</span>
          </h2>
          <p className="text-[#9CCBE6]/60 text-base max-w-xl mx-auto">
            كل محاضرة مكتملة بفيديو الشرح + ملف PDF + اختبار + حل الأسئلة
          </p>
        </div>

        {/* Folder cards with accordion */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6 mb-16">
          {units.map((unit) => {
            const isOpen = openId === unit.id;
            return (
              <div
                key={unit.id}
                className="group relative flex flex-col items-center gap-4 cursor-pointer"
                onClick={() => toggle(unit.id)}
              >
                {/* Card background */}
                <div
                  className="absolute inset-0 rounded-3xl transition-all duration-300"
                  style={{
                    background: isOpen
                      ? `linear-gradient(135deg, rgba(${unit.color === '#C9922A' ? '201,146,42' : unit.color === '#377EA3' ? '55,126,163' : '25,78,107'},0.15) 0%, rgba(8,22,48,0.8) 100%)`
                      : 'rgba(15,30,55,0.4)',
                    border: `1px solid ${isOpen ? unit.color + '40' : 'rgba(156,203,230,0.08)'}`,
                    boxShadow: isOpen ? `0 0 40px ${unit.color}15` : 'none',
                    transform: isOpen ? 'translateY(-4px)' : undefined,
                  }}
                />

                {/* Gold top accent */}
                <div
                  className="absolute top-0 left-1/2 -translate-x-1/2 h-0.5 rounded-full transition-all duration-500"
                  style={{
                    width: isOpen ? '70%' : '0%',
                    background: `linear-gradient(90deg, transparent, ${unit.color}, transparent)`,
                  }}
                />

                <div className="relative z-10 flex flex-col items-center gap-3 py-8 px-4 w-full">
                  {/* Folder component */}
                  <div className="pointer-events-none">
                    <Folder
                      color={unit.color}
                      size={1.3}
                      items={unit.items}
                      open={isOpen}
                    />
                  </div>

                  {/* Label */}
                  <div className="text-center mt-2">
                    <div
                      className="font-display font-bold text-base transition-colors duration-300"
                      style={{ color: isOpen ? unit.color : '#F2F2F2' }}
                    >
                      {unit.label}
                    </div>
                    <div className="text-[#9CCBE6]/55 text-xs mt-0.5">{unit.labelAr}</div>
                    <div
                      className="text-xs font-bold mt-2 px-2 py-0.5 rounded-full"
                      style={{
                        background: `${unit.color}18`,
                        color: unit.color,
                        border: `1px solid ${unit.color}30`,
                      }}
                    >
                      {unit.count}
                    </div>
                  </div>

                  {/* Open indicator */}
                  <div
                    className="text-xs transition-all duration-300"
                    style={{ color: isOpen ? unit.color : 'rgba(156,203,230,0.35)' }}
                  >
                    {isOpen ? '▲ إغلاق' : '▼ فتح'}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Content-type feature grid */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          {contentTypes.map((item) => (
            <div
              key={item.label}
              className="glass-card p-6 text-center group cursor-default"
            >
              <div
                className="w-8 h-0.5 mx-auto mb-4 rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                style={{ background: 'linear-gradient(90deg, #C9922A, #E8B84B)' }}
              />
              <div className="text-3xl mb-3">{item.icon}</div>
              <div className="text-[#F2F2F2] font-semibold text-sm mb-1">{item.label}</div>
              <div className="text-[#9CCBE6]/50 text-xs">{item.desc}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Gold bottom border */}
      <div
        className="absolute bottom-0 left-1/2 -translate-x-1/2 w-64 h-px"
        style={{ background: 'linear-gradient(90deg, transparent, #C9922A, transparent)' }}
      />
    </section>
  );
}
