/** The app sections, shared by the header nav and the landing page. Plain routes only. */
export const SECTIONS = [
  { href: "/cases", label: "Cases" },
  { href: "/cases/lists/work-status", label: "Work status" },
  { href: "/inquiries", label: "Inquiries" },
  { href: "/firms", label: "Firms" },
  { href: "/attorneys", label: "Attorneys" },
  { href: "/clients", label: "Clients" },
  { href: "/time", label: "Time" },
  { href: "/bills", label: "Bills" },
  { href: "/expenses", label: "Expenses" },
  { href: "/funds", label: "Income" },
  { href: "/bank-review", label: "Bank review" },
  { href: "/documents", label: "Documents" },
  { href: "/reports", label: "Reports" },
  { href: "/dashboard", label: "Dashboard" },
  { href: "/tickets", label: "Tickets" },
] as const;

/** Sections that need finance access (lib/auth/session.ts#requireFinance). */
const FINANCE: readonly string[] = ["/expenses", "/funds", "/bank-review", "/reports"];

/** The links to show: everything, minus the finance sections for a signed-in user who cannot open them. */
export const sectionsFor = (session: { financeAccess: boolean } | null) =>
  session && !session.financeAccess ? SECTIONS.filter((s) => !FINANCE.includes(s.href)) : SECTIONS;
