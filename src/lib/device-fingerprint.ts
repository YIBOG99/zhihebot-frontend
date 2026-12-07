const storageKey = 'zhihe-purchase-device-v1';
const fingerprintPattern = /^[0-9a-f]{64}$/;
let fingerprint: Promise<string> | undefined;

async function createFingerprint(): Promise<string> {
  try {
    const stored = localStorage.getItem(storageKey);
    if (stored && fingerprintPattern.test(stored)) return stored;
  } catch { /* The cookie can survive unavailable local storage. */ }

  const cookie = document.cookie.match(/(?:^|;\s*)zhihe_purchase_device=([a-f0-9]{64})(?:;|$)/)?.[1];
  if (cookie) return cookie;

  const signals = [crypto.randomUUID(), navigator.userAgent, navigator.platform, navigator.maxTouchPoints,
    screen.colorDepth, Math.min(screen.width, screen.height), Math.max(screen.width, screen.height)];
  const buffer = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(signals)));
  const hash = Array.from(new Uint8Array(buffer), byte => byte.toString(16).padStart(2,'0')).join('');
  try { localStorage.setItem(storageKey, hash); } catch { /* Use the first-party cookie. */ }
  document.cookie = 'zhihe_purchase_device=' + hash + '; Path=/; Max-Age=31536000; SameSite=Strict; Secure';
  return hash;
}

export function purchaseDevice() {
  return fingerprint ??= createFingerprint().catch(error => {
    fingerprint = undefined;
    throw error;
  });
}
