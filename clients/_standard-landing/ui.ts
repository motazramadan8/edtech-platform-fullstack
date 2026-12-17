/** The template's own fixed words (buttons, labels, footer links), in the two interface languages. */
export interface UiText {
  login: string;
  haveAccount: string;
  menuOpen: string;
  menuClose: string;
  menuLabel: string;
  lightMode: string;
  darkMode: string;
  home: string;
  footerLabel: string;
  studentLogin: string;
  terms: string;
  privacy: string;
  returns: string;
  rights: string;
  rated: string;
  marqueeLabel: string;
  levelPlaceholder: string;
}

const AR: UiText = {
  login: "تسجيل الدخول",
  haveAccount: "لديّ حساب",
  menuOpen: "فتح القائمة",
  menuClose: "إغلاق القائمة",
  menuLabel: "القائمة الرئيسية",
  lightMode: "الوضع الفاتح",
  darkMode: "الوضع الداكن",
  home: "الرئيسية",
  footerLabel: "روابط مهمة",
  studentLogin: "دخول الطلاب",
  terms: "الشروط والأحكام",
  privacy: "سياسة الخصوصية",
  returns: "سياسة الاسترجاع",
  rights: "جميع الحقوق محفوظة.",
  rated: "التقييم 5 من 5",
  marqueeLabel: "كلمات رئيسية",
  levelPlaceholder: "صورة مؤقتة — استبدلها بصورة المستوى",
};

const EN: UiText = {
  login: "Log in",
  haveAccount: "I have an account",
  menuOpen: "Open menu",
  menuClose: "Close menu",
  menuLabel: "Main",
  lightMode: "Light mode",
  darkMode: "Dark mode",
  home: "home",
  footerLabel: "Footer",
  studentLogin: "Student login",
  terms: "Terms & conditions",
  privacy: "Privacy policy",
  returns: "Return policy",
  rights: "All rights reserved.",
  rated: "Rated 5 out of 5",
  marqueeLabel: "Keywords",
  levelPlaceholder: "Placeholder image — replace with the level photo",
};

export const uiText = (lang: string): UiText => (lang === "ar" ? AR : EN);

/** Letters that may be split apart, scrambled or spaced out. Arabic joins, so it keeps whole words. */
export const isLatin = (text: string): boolean => !/[֐-ࣿיִ-﷿ﹰ-﻿]/.test(text);
