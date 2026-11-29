import nodemailer from 'nodemailer';
import type { Env } from '../config/env.js';

export interface Mailer { send(msg: { to: string; subject: string; text: string; html?: string }): Promise<void> }

export function makeMailer(env: Env, log: { info: (o: unknown, m?: string) => void }): Mailer {
  if (!env.SMTP_HOST) {
    // The body can carry a reset token, so only the envelope is logged.
    return { async send(msg) { log.info({ to: msg.to, subject: msg.subject }, 'mail not sent: SMTP is not configured'); } };
  }
  const transport = nodemailer.createTransport({
    host: env.SMTP_HOST, port: env.SMTP_PORT, secure: env.SMTP_PORT === 465,
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined,
  });
  return { async send(msg) { await transport.sendMail({ from: env.MAIL_FROM ?? env.SMTP_USER, ...msg }); } };
}
