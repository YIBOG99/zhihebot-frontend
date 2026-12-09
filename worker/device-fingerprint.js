export async function purchaseDevice(request, secret) {
  const value = request.headers.get("X-Purchase-Device");
  return deviceDigest(value, secret);
}

export async function deviceDigest(value, secret) {
  if (!secret || !/^[a-f0-9]{64}$/.test(value ?? "")) return null;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const bytes = await crypto.subtle.sign("HMAC", key, encoder.encode("store-device-v1:" + value));
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join("");
}
