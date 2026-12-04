/**
 * Site-wide config. Navigation stays in code (structural links).
 * Company and contact details come from WordPress (ตั้งค่าเว็บไซต์) via
 * getSiteSettings(); the values here are only the fallback when WordPress
 * is not configured. Footer columns are built in getFooterColumns().
 */

export type NavItem = {
  label: string;
  href: string;
};

export type FooterColumn = {
  title: string;
  links: NavItem[];
};

export const mainNav: NavItem[] = [
  { label: "สินค้า", href: "/products" },
  { label: "บริการ", href: "/services" },
  { label: "ผลงาน", href: "/portfolio" },
  { label: "เกี่ยวกับเรา", href: "/about" },
];

/** The site's main conversion. Every "ขอใบเสนอราคา" button points here. */
export const headerCta: NavItem = { label: "ขอใบเสนอราคา", href: "/quote" };

export const company = {
  nameTh: "บริษัท อีวีสตาร์ โซลูชั่น จำกัด",
  nameEn: "EVSTAR SOLUTIONS CO., LTD.",
};

// Fallback values — the live details are entered in WordPress (ตั้งค่าเว็บไซต์)
export const contact = {
  phone: "063 792 9888",
  phoneHref: "tel:+66637929888",
  email: "info@evstar.co.th",
  lineUrl: "#line-oa", // TODO: LINE OA link from the client
  address: "41/58 ม. 6 ต.บางโฉลง อ.บางพลี จ.สมุทรปราการ 10540",
  openingHours: "09:00–18:00 น.", // TODO: confirm days with the client
};

export const legalLinks: NavItem[] = [
  { label: "นโยบายความเป็นส่วนตัว", href: "/privacy-policy" },
];
