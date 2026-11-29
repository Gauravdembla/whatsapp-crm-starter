/**
 * What a WhatsApp send failure means, for the people running campaigns. Codes are Meta's
 * (https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes); titles without a
 * code are the CRM's own reasons for not sending.
 */
const BY_CODE: Record<number, string> = {
  0: "The sender couldn't sign in to WhatsApp. Check the connection.",
  190: "The sender's access has expired. Reconnect it on the Connections page.",
  368: "WhatsApp has temporarily blocked this sender for breaking its rules.",
  470: "More than 24 hours since this person last wrote to you, so only a template can be sent.",
  130429: "WhatsApp's speed limit was reached. The CRM slows down and tries again.",
  131000: "Something went wrong at WhatsApp. Try again later.",
  131005: "The sender doesn't have permission to send. Check the connection.",
  131008: "A value the template needs was missing.",
  131009: "A value in the message isn't valid for this template.",
  131021: "The sender and the recipient are the same number.",
  131026: "Couldn't be delivered. The number may not be on WhatsApp, or their app may be too old.",
  131031: "The sender's WhatsApp account is locked or restricted.",
  131042: "There is a payment problem on the WhatsApp Business account.",
  131045: "The sender's number isn't registered with WhatsApp.",
  131047: "More than 24 hours since this person last wrote to you, so only a template can be sent.",
  131048: "WhatsApp slowed this sender down because of spam reports or low quality. Check its quality rating before sending more.",
  131049: "WhatsApp held this back so the person doesn't get too many marketing messages. Try them again another day.",
  131050: "This person has turned off marketing messages from your business.",
  131051: "WhatsApp doesn't support this kind of message.",
  131053: "The header file couldn't be downloaded, or its format isn't accepted. Check the link opens in a browser.",
  131056: "Too many messages to the same person in a short time.",
  132000: "The number of values filled in doesn't match the template.",
  132001: "This template doesn't exist on the sender, or isn't approved in this language.",
  132005: "The message is too long once the values are filled in.",
  132007: "The template's wording breaks WhatsApp's rules.",
  132012: "A value doesn't match the template's format, for example text where an image is expected.",
  132015: "The template is paused because of low quality.",
  132016: "The template has been disabled.",
  133010: "The sender's number isn't registered with WhatsApp.",
};

const BY_TITLE: Record<string, string> = {
  suppressed: "Not sent: the number is on the do-not-contact list.",
  invalid_phone: "Not sent: the phone number isn't valid.",
  unknown_after_crash: "The server restarted while sending, so it isn't known whether this reached them. It wasn't retried, to avoid a double send.",
};

/** A plain sentence for a failed or skipped send; falls back to what Meta said. */
export function describeSendError(code: number | null | undefined, title: string | null | undefined, detail?: string | null): string | null {
  if (code !== null && code !== undefined && BY_CODE[code]) return BY_CODE[code];
  if (title && BY_TITLE[title]) return BY_TITLE[title];
  const said = detail || title;
  if (!said) return null;
  return code !== null && code !== undefined ? `WhatsApp said: ${said} (code ${code})` : said.replace(/_/g, " ");
}
