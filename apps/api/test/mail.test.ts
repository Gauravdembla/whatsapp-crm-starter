import { describe, it, expect } from 'vitest';
import { makeMailer } from '../src/lib/mail.js';
import type { Env } from '../src/config/env.js';

describe('mailer without SMTP', () => {
  it('never logs the message body, which can hold a reset token', async () => {
    const logged: unknown[] = [];
    const mailer = makeMailer({ SMTP_HOST: undefined } as unknown as Env, { info: (o) => { logged.push(o); } });
    await mailer.send({ to: 'a@example.com', subject: 'Reset your password', text: 'https://crm.example.com/reset-password?token=secret-token' });
    expect(JSON.stringify(logged)).not.toContain('secret-token');
    expect(logged).toEqual([{ to: 'a@example.com', subject: 'Reset your password' }]);
  });
});
