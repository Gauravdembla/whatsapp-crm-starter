/** Outbound HTTP client used by webhooks and integrations; swappable in tests via `setFetch`. */
export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const realFetch: FetchLike = (input, init) => globalThis.fetch(input, init);
let current: FetchLike = realFetch;

export const getFetch = (): FetchLike => current;
export function setFetch(f: FetchLike | null): void { current = f ?? realFetch; }

export const truncate = (s: string, max = 2000): string => (s.length > max ? `${s.slice(0, max)}…` : s);
