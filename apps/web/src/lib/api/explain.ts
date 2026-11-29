import type { Problem } from "./problem";

/** What the person using the dashboard is told about a failure. */
export interface Explained {
  title: string;
  message: string;
  fields: { label: string; message: string }[];
  /** The API request id, for the CRM team to find the server log. */
  reference?: string;
  /** Worth passing to the CRM team: the fault is on the server or in the dashboard, not in what was typed. */
  forTeam: boolean;
}

const TRY_AGAIN_THEN_TEAM = "Try again; if it keeps happening, tell the CRM team and give them the error reference.";

const NETWORK: Explained = {
  title: "Can't reach the server",
  message: "The dashboard couldn't contact the CRM server. Check your internet connection, then try again.",
  fields: [],
  forTeam: false,
};

const TIMEOUT: Explained = {
  title: "The server is taking too long",
  message: "The CRM server didn't answer in time, so this may not have been done. Wait a moment, refresh, and check before trying again.",
  fields: [],
  forTeam: false,
};

const UNAVAILABLE = {
  title: "Server unavailable",
  message: "The CRM server isn't responding right now — it may be restarting after an update. Wait a minute, then try again.",
};

const GENERIC_SERVER_DETAILS = new Set(["Internal error", "Response serialization failed", "Internal Server Error"]);

const TITLES: Record<string, string> = {
  unauthorized: "Signed out",
  invalid_credentials: "Wrong email or password",
  account_disabled: "Account disabled",
  forbidden: "Not allowed",
  not_found: "Not found",
  validation_error: "Check the form",
  bad_request: "Check the details",
  rate_limited: "Too many attempts",
  export_expired: "No longer available",
};

const TITLES_BY_STATUS: Record<number, string> = {
  400: "Check the details",
  401: "Signed out",
  403: "Not allowed",
  404: "Not found",
  409: "Can't do that right now",
  410: "No longer available",
  413: "Too big",
  429: "Too many attempts",
};

function titleFor(p: Problem): string {
  const known = TITLES[p.title];
  if (known) return known;
  if (/_exists$/.test(p.title)) return "Already exists";
  if (/_in_use$/.test(p.title)) return "Still in use";
  if (/_not_ready$/.test(p.title)) return "Not ready yet";
  return TITLES_BY_STATUS[p.status] ?? "Couldn't do that";
}

/** `customFields.leadSource` / `/body/phone` → "Custom fields › lead source" / "Phone". */
export function fieldLabel(path: string): string {
  const parts = path
    .split(/[./]/)
    .filter((s) => s && s !== "body" && s !== "query" && s !== "params")
    .map((s) => (/^\d+$/.test(s) ? `#${Number(s) + 1}` : s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase()));
  const label = parts.join(" › ");
  return label ? label.charAt(0).toUpperCase() + label.slice(1) : "";
}

const FIELD_MESSAGES: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/received undefined|^Required$/i, () => "is required"],
  [/expected string to have >=1 characters?/i, () => "can't be empty"],
  [/expected string to have >=(\d+) characters?/i, (m) => `must be at least ${m[1]} characters`],
  [/expected string to have <=(\d+) characters?/i, (m) => `is too long (at most ${m[1]} characters)`],
  [/expected array to have >=1 items?/i, () => "needs at least one choice"],
  [/expected array to have <=(\d+) items?/i, (m) => `has too many choices (at most ${m[1]})`],
  [/expected number to be >=(-?[\d.]+)/i, (m) => `must be ${m[1]} or more`],
  [/expected number to be <=(-?[\d.]+)/i, (m) => `must be ${m[1]} or less`],
  [/expected (number|int)/i, () => "must be a number"],
  [/expected boolean/i, () => "must be yes or no"],
  [/expected date|Invalid date|Invalid ISO datetime/i, () => "must be a valid date"],
  [/Invalid UUID/i, () => "isn't a valid choice — pick it again from the list"],
  [/Invalid email/i, () => "isn't a valid email address"],
  [/Invalid URL/i, () => "isn't a valid link (it should start with https://)"],
  [/Invalid option|Invalid enum value/i, () => "isn't one of the allowed choices"],
  [/Unrecognized keys?/i, () => "has an unexpected value"],
];

export function plainFieldMessage(message: string): string {
  for (const [re, say] of FIELD_MESSAGES) {
    const m = message.match(re);
    if (m) return say(m);
  }
  return message;
}

function explainServerFault(p: Problem): Explained {
  const generic = !p.detail || GENERIC_SERVER_DETAILS.has(p.detail);
  return {
    title: "Server problem",
    message: generic ? `Something went wrong on the server, so this wasn't done. ${TRY_AGAIN_THEN_TEAM}` : p.detail ?? "",
    fields: [],
    reference: p.requestId,
    forTeam: true,
  };
}

/**
 * Turns an RFC 7807 problem into words for staff. A problem without the API's `type` was synthesised
 * by `toProblem`: something in front of the API (the proxy, the host) answered instead of the API.
 */
export function explainProblem(p: Problem): Explained {
  const fromApi = p.type !== "about:blank";
  const base = { fields: [], reference: p.requestId, forTeam: false };
  if (p.status === 502 && fromApi && p.detail) return { ...base, title: "Couldn't finish", message: p.detail };
  if (p.status >= 502 || (p.status >= 500 && !fromApi)) return { ...base, ...UNAVAILABLE };
  if (p.status >= 500) return explainServerFault(p);
  if (p.status === 404 && p.detail?.startsWith("Route ")) {
    return { ...base, title: "Not available yet", message: `The server doesn't have this feature yet — the dashboard may be newer than the server. Refresh the page; if it still happens, tell the CRM team.`, forTeam: true };
  }
  if (p.title.startsWith("FST_")) {
    return { ...base, title: "Request not understood", message: `The server couldn't read what the dashboard sent. Refresh the page and try again; if it keeps happening, tell the CRM team.`, forTeam: true };
  }
  if (p.status === 413) return { ...base, title: "Too big", message: "That's too big to upload. Try a smaller file, or split it into parts." };
  if (p.title === "validation_error") {
    const fields = (p.errors ?? []).map((e) => ({ label: fieldLabel(e.path), message: plainFieldMessage(e.message) }));
    return { ...base, title: "Check the form", message: fields.length ? "Some details need fixing:" : "Some details need fixing.", fields, forTeam: fields.length === 0 };
  }
  if (p.status === 401 && p.title === "unauthorized") return { ...base, title: "Signed out", message: "Your session has ended. Sign in again to continue." };
  if (p.status === 403 && p.detail === "Insufficient permissions") return { ...base, title: "Not allowed", message: "Your role can't do this. Ask an admin if you need it." };
  return { ...base, title: titleFor(p), message: p.detail || titleFor(p) };
}

/** Errors thrown before any response arrived (offline, DNS, CORS, a timeout). */
export function explainTransportError(e: unknown): Explained | undefined {
  if (!(e instanceof Error)) return undefined;
  if (e.name === "TimeoutError" || e.name === "AbortError") return TIMEOUT;
  if (e instanceof TypeError && /fetch|network|load failed/i.test(e.message)) return NETWORK;
  return undefined;
}

/** A one-line version for toasts and inline hints, carrying the reference when the team needs it. */
export function oneLine(x: Explained): string {
  const reference = x.forTeam && x.reference ? ` Error reference: ${x.reference}` : "";
  const [first, ...rest] = x.fields;
  if (!first) return x.message + reference;
  const field = first.label ? `${first.label} ${first.message}` : first.message;
  return (rest.length ? `${field} (and ${rest.length} more)` : field) + reference;
}
