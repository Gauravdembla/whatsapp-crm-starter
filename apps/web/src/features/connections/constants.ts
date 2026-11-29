import { PROVIDERS, type Provider } from "@aoe/shared";

/**
 * Customer-facing names for the two WhatsApp providers. The stored enum values (`meta_cloud`,
 * `wateam`) never change; this map is the single source of truth for how they are spelled in the UI.
 * "Meta app" screens keep Meta's own name, because they really are Meta developer apps.
 */
export const PROVIDER_LABEL: Record<Provider, string> = {
  meta_cloud: "Wa Cloud",
  wateam: "Wa Team",
};

export const providerLabel = (provider: string): string => PROVIDER_LABEL[provider as Provider] ?? provider;

export const PROVIDER_OPTIONS = PROVIDERS.map((value) => ({ value, label: PROVIDER_LABEL[value] }));
