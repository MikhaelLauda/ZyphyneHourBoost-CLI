import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

function keyFromSecret(secret) {
  if (!secret || secret.length < 32) throw new Error('ZYPHYNEBOOSTER_SECRET must be at least 32 characters.');
  return createHash('sha256').update(secret, 'utf8').digest();
}

export function encryptToken(token, secret) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyFromSecret(secret), iv);
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return { version: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') };
}

export function decryptToken(record, secret) {
  if (!record || record.version !== 1 || !record.iv || !record.tag || !record.data) throw new Error('Saved session format is not recognized.');
  const decipher = createDecipheriv('aes-256-gcm', keyFromSecret(secret), Buffer.from(record.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(record.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(record.data, 'base64')), decipher.final()]).toString('utf8');
}
