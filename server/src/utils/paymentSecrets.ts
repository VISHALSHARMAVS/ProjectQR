import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';

const prefix = 'enc:v1:';

function encryptionKey(): Buffer {
  // The dedicated key is preferred. SESSION_SECRET is a safe compatibility fallback
  // for existing deployments, and is already required to be private in production.
  return createHash('sha256')
    .update(env.PAYMENT_CREDENTIALS_KEY || env.SESSION_SECRET)
    .digest();
}

export function encryptPaymentSecret(value: unknown): unknown {
  if (typeof value !== 'string' || !value || value.startsWith(prefix)) return value;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${prefix}${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptPaymentSecret(value: unknown): unknown {
  if (typeof value !== 'string' || !value || !value.startsWith(prefix)) return value;
  const [ivEncoded, tagEncoded, encryptedEncoded] = value.slice(prefix.length).split(':');
  if (!ivEncoded || !tagEncoded || !encryptedEncoded) throw new Error('Stored payment credential is malformed.');
  try {
    const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(ivEncoded, 'base64'));
    decipher.setAuthTag(Buffer.from(tagEncoded, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(encryptedEncoded, 'base64')),
      decipher.final()
    ]).toString('utf8');
  } catch {
    throw new Error('Could not decrypt stored payment credentials. Check that PAYMENT_CREDENTIALS_KEY has not changed.');
  }
}
