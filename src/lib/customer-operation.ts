import { purchaseDevice } from '@/lib/device-fingerprint';
import { supabase } from '@/supabase/client';

export async function customerOperation<T>(operation: 'lookup' | 'cancel' | 'balance' | 'recharge' | 'orders', input: object, signal?: AbortSignal): Promise<T> {
  const { data: { session } } = await supabase.auth.getSession();
  const response = await fetch('/api/zpay/customer/' + operation, {
    method: 'POST',
    signal,
    headers: {
      'Content-Type': 'application/json',
      ...(operation === 'balance' || operation === 'recharge' ? { 'X-Purchase-Device': await purchaseDevice() } : {}),
      ...(session ? { Authorization: 'Bearer ' + session.access_token } : {}),
    },
    body: JSON.stringify(input),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || '服务暂不可用，请稍后重试');
  return result.data as T;
}

export async function ownOrder<T>(id: string, signal?: AbortSignal): Promise<T | null> {
  const rows = await customerOperation<T[]>('orders', { _order_id: id }, signal);
  return rows[0] ?? null;
}
