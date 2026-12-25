// Optional Web Crypto passphrase encryption (PBKDF2 SHA-256 + AES-GCM-256)
// Used strictly when a user opts in to encrypting BYOK API keys inside a backup file.

export interface EncryptedPayload {
  alg: 'AES-GCM-256';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string; // base64
  iv: string;   // base64
  ct: string;   // base64
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations = 100000): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptApiKeysJson(data: Record<string, string>, passphrase: string): Promise<EncryptedPayload> {
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(iv);
  const iterations = 100000;
  const key = await deriveKey(passphrase, salt, iterations);
  const pt = new TextEncoder().encode(JSON.stringify(data));
  const ctBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, pt);
  return {
    alg: 'AES-GCM-256',
    kdf: 'PBKDF2-SHA256',
    iterations,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(ctBuf))
  };
}

export async function decryptApiKeysJson(
  payload: EncryptedPayload,
  passphrase: string
): Promise<Record<string, string>> {
  const salt = base64ToBytes(payload.salt);
  const iv = base64ToBytes(payload.iv);
  const ct = base64ToBytes(payload.ct);
  const key = await deriveKey(passphrase, salt, payload.iterations || 100000);
  const ptBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
  const parsed = JSON.parse(new TextDecoder().decode(ptBuf));
  if (!parsed || typeof parsed !== 'object') throw new Error('Invalid decrypted payload');
  return parsed as Record<string, string>;
}
