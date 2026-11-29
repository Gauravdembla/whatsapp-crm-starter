/**
 * Display helper for E.164 numbers. Indian numbers render as `+91 98765 43210`;
 * other countries get a plain `+CC rest` grouping. Never use this for storage —
 * normalise through `@aoe/normaliser` on the API side.
 */
export function formatPhone(e164: string | null | undefined, fallback = "—"): string {
  if (!e164) return fallback;
  const digits = e164.replace(/[^\d]/g, "");
  if (!digits) return fallback;
  if (digits.length === 12 && digits.startsWith("91")) {
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  }
  if (digits.length === 10) return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
  const cc = digits.length > 10 ? digits.slice(0, digits.length - 10) : digits.slice(0, 1);
  const rest = digits.slice(cc.length);
  const grouped = rest.replace(/(\d{3})(?=\d)/g, "$1 ").trim();
  return `+${cc} ${grouped}`;
}

export function phoneHref(e164: string | null | undefined): string | undefined {
  if (!e164) return undefined;
  return `https://wa.me/${e164.replace(/[^\d]/g, "")}`;
}
