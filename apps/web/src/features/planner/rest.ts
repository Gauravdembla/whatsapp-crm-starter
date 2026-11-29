import { APP_TIMEZONE } from "@/lib/format/date";

/** the owner (7 Oct 2026): a number with a spam strike sends nothing for 3 months, then 2 batches at most. */
export const REST_MONTHS = 3;
export const AFTER_REST_BATCHES = 2;

/** The date `months` from today in India, as YYYY-MM-DD. */
export const monthsAhead = (months: number) => {
  const [y, m, d] = new Date().toLocaleDateString("en-CA", { timeZone: APP_TIMEZONE }).split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1 + months, d!)).toISOString().slice(0, 10);
};
