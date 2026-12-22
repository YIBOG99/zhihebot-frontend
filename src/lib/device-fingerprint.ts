const storageKey = 'zhihe-purchase-device-v1';
const fingerprintPattern = /^[0-9a-f]{64}$/;
let fingerprint: Promise<string> | undefined;

async function createFingerprint(seed?: string): Promise<string> {
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored && fingerprintPattern.test(stored)) return stored;
  } catch { /* The cookie can survive unavailable local storage. */ }

  try {
    const cookie = document.cookie.match(/(?:^|;\s*)zhihe_purchase_device=([a-f0-9]{64})(?:;|$)/)?.[1];
    if (cookie) return cookie;
  } catch { /* Some embedded browsers deny cookie access. */ }

  // Opaque random identifier in the same 64-hex format, including on older
  // Chromium builds without randomUUID. Existing identifiers are never rotated here.
  const hash = seed && fingerprintPattern.test(seed) ? seed :
    Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2,'0')).join('');
  try { localStorage.setItem(storageKey, hash); } catch { /* Use the first-party cookie. */ }
  try {
    document.cookie = 'zhihe_purchase_device=' + hash + '; Path=/; Max-Age=31536000; SameSite=Strict; Secure';
  } catch { /* Retain the identifier in local storage or in memory. */ }
  return hash;
}

export function purchaseDevice(seed?: string) {
  return fingerprint ??= createFingerprint(seed).catch(error => {
    fingerprint = undefined;
    throw error;
  });
}
