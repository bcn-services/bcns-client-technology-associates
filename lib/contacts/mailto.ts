/** mailto: links that open the user's own mail program. */
import { parseAddresses } from "@/lib/bill-docs/send";

export type MailParts = { cc?: string; bcc?: string; subject?: string; body?: string };

// encodeURIComponent, not URLSearchParams: mail programs read "+" as a plus sign. "@" stays readable.
const enc = (s: string) => encodeURIComponent(s).replace(/%40/g, "@");
/** Each address encoded, comma separated; null when any entry is malformed. */
const addresses = (raw: string) => parseAddresses(raw)?.map(enc).join(",") ?? null;

/**
 * With no `parts`: a blank compose window to `to`, or null when the address is blank or malformed (show plain text).
 * With `parts` (a prepared draft) there is always a link; a malformed list is passed through for the user to fix.
 */
export function mailtoHref(to: string | null | undefined): string | null;
export function mailtoHref(to: string, parts: MailParts): string;
export function mailtoHref(to: string | null | undefined, parts?: MailParts): string | null {
  const raw = to?.trim() ?? "";
  const list = addresses(raw);
  if (!parts) return list ? `mailto:${list}` : null;
  const query = (["cc", "bcc", "subject", "body"] as const).flatMap((k) => {
    const v = parts[k];
    if (!v) return [];
    const value = k === "cc" || k === "bcc" ? addresses(v) ?? enc(v) : encodeURIComponent(v.replace(/\r\n|\r|\n/g, "\r\n"));
    return [`${k}=${value}`];
  });
  return `mailto:${list ?? enc(raw)}${query.length ? `?${query.join("&")}` : ""}`;
}
