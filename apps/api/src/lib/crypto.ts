import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
const ARGON2ID = 2; // @node-rs/argon2 Algorithm.Argon2id (const enum; inlined to satisfy verbatimModuleSyntax)
import bcrypt from 'bcryptjs';

export const sha256 = (s: string | Buffer): Buffer => createHash('sha256').update(s).digest();
export const hmacSha256Hex = (key: string | Buffer, s: string | Buffer): string => createHmac('sha256', key).update(s).digest('hex');
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');
export const safeEqual = (a: Buffer, b: Buffer): boolean => a.length === b.length && timingSafeEqual(a, b);

export const hashPassword = (pw: string): Promise<string> => argonHash(pw, { algorithm: ARGON2ID, memoryCost: 19456, timeCost: 2, parallelism: 1 });

/** Verifies argon2id hashes and legacy bcrypt ($2a/$2b) hashes from the old CRM. */
export async function verifyPassword(hash: string, pw: string): Promise<{ ok: boolean; needsRehash: boolean }> {
  if (hash.startsWith('$argon2')) return { ok: await argonVerify(hash, pw).catch(() => false), needsRehash: false };
  if (hash.startsWith('$2')) return { ok: await bcrypt.compare(pw, hash), needsRehash: true };
  return { ok: false, needsRehash: false };
}

/** AES-256-GCM: output = iv(12) || tag(16) || ciphertext. */
export function makeCipher(keyHex: string) {
  const key = Buffer.from(keyHex, 'hex');
  if (key.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY must be 32 bytes');
  return {
    encrypt(plain: string): Buffer {
      const iv = randomBytes(12);
      const c = createCipheriv('aes-256-gcm', key, iv);
      const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
      return Buffer.concat([iv, c.getAuthTag(), ct]);
    },
    decrypt(buf: Buffer): string {
      const iv = buf.subarray(0, 12), tag = buf.subarray(12, 28), ct = buf.subarray(28);
      const d = createDecipheriv('aes-256-gcm', key, iv);
      d.setAuthTag(tag);
      return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
    },
  };
}
export type Cipher = ReturnType<typeof makeCipher>;
