export interface ProviderError {
  code: number;
  title: string;
  message: string;
  details?: string;
  httpStatus: number;
  /** true when the request never reached the provider (timeout, DNS, reset). */
  network?: boolean;
}

/** `queueId` is wa.team's own reference for the send; Meta Cloud does not issue one. */
export type SendResult = { ok: true; wamid: string; queueId?: string | null } | { ok: false; error: ProviderError };

export interface TemplateComponentParameter {
  type: 'text' | 'image' | 'video' | 'document' | 'payload' | 'coupon_code';
  parameter_name?: string;
  text?: string;
  payload?: string;
  coupon_code?: string;
  image?: { link?: string; id?: string };
  video?: { link?: string; id?: string };
  document?: { link?: string; id?: string; filename?: string };
}

export interface TemplateComponent {
  type: 'header' | 'body' | 'button';
  sub_type?: 'url' | 'quick_reply' | 'copy_code';
  index?: string;
  parameters: TemplateComponentParameter[];
}

export interface TemplateMessage {
  to: string;
  name: string;
  language: string;
  components: TemplateComponent[];
}

export interface MetaTemplate {
  id: string;
  name: string;
  language: string;
  status: string;
  category?: string;
  parameter_format?: 'POSITIONAL' | 'NAMED';
  components?: unknown[];
}

export interface PhoneNumberHealth {
  displayPhone?: string;
  verifiedName?: string;
  qualityRating?: string;
  messagingTier?: string;
  nameStatus?: string;
}

export interface MediaUpload { buffer: Buffer; mime: string; filename: string }

export interface WhatsAppProvider {
  sendTemplate(msg: TemplateMessage): Promise<SendResult>;
  listTemplates(): Promise<MetaTemplate[]>;
  getTemplate(id: string): Promise<MetaTemplate | null>;
  uploadMedia(m: MediaUpload): Promise<{ ok: true; mediaId: string } | { ok: false; error: ProviderError }>;
  getPhoneNumberHealth(): Promise<{ ok: true; health: PhoneNumberHealth } | { ok: false; error: ProviderError }>;
}

export interface ProviderConfig {
  provider: 'meta_cloud' | 'wateam';
  phoneNumberId: string;
  wabaId: string | null;
  graphVersion: string;
  apiBaseUrl: string | null;
  accessToken: string;
  crmApiKey: string | null;
}

export type ProviderFactory = (cfg: ProviderConfig) => WhatsAppProvider;
