// Bind the first page decision to the exact device checked at the edge. This
// digest is only a local comparison, never a credential accepted by an API.
export async function guestDeviceTag(device) {
  const bytes = new TextEncoder().encode('home-v1:' + device);
  const tag = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(tag), byte => byte.toString(16).padStart(2, '0')).join('');
}
