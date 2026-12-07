import { useQuery } from '@tanstack/react-query';
// 邀请有礼：专属邀请码、待生效推荐人（本机暂存）、归因绑定与统计
import { useEffect, useState } from 'react';
import { supabase } from '@/supabase/client';

const PENDING_KEY = 'zh_ref_pending_v1';

/** 从 ?ref=XXX 或落地页 hash 里取推荐人邀请码，暂存本机等待注册后绑定 */
export function captureReferralCode(): string | null {
  try {
    const url = new URL(window.location.href);
    const fromQuery = url.searchParams.get('ref') || url.searchParams.get('invite');
    const fromHash = /[#&?]ref=([A-Za-z0-9]+)/.exec(url.hash)?.[1];
    const raw = (fromQuery || fromHash || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4,16}$/.test(raw)) return null;
    sessionStorage.setItem(PENDING_KEY, raw);
    console.log('[referral] 已记录推荐人邀请码:', raw);
    return raw;
  } catch (e) {
    console.warn('[referral] 解析邀请码失败（隐私模式等不影响下单）:', e);
    return null;
  }
}

export function readPendingReferralCode(): string | null {
  try {
    return sessionStorage.getItem(PENDING_KEY);
  } catch {
    return null;
  }
}

function clearPendingReferralCode() {
  try {
    sessionStorage.removeItem(PENDING_KEY);
  } catch { /* 忽略 */ }
}

/** PostgREST 对 TABLE(ok,...) 的布尔列序列化不可靠，统一以「有无传输层 error」+ 宽松取值判定 */
function firstRow<T>(data: unknown): T | null {
  if (Array.isArray(data)) return (data[0] as T) ?? null;
  return (data as T) ?? null;
}

/** 取（必要时生成）我的专属邀请码 */
export async function fetchMyInviteCode(): Promise<{ code: string | null; failed: boolean }> {
  const { data, error } = await supabase.rpc('my_invite_code');
  if (!error) {
    const row = firstRow<{ ok?: boolean; code?: string | null }>(data);
    if (row?.code) return { code: row.code, failed: false };
  } else {
    console.error('[referral] my_invite_code RPC failed:', error.code, error.message);
  }

  // Fallback for environments where the RPC migration is not deployed yet.
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) return { code: null, failed: true };
  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('invite_code')
    .eq('id', authData.user.id)
    .maybeSingle();
  if (profileError) {
    console.error('[referral] profile invite-code fallback failed:', profileError.code, profileError.message);
    return { code: null, failed: true };
  }
  return { code: profile?.invite_code ?? null, failed: !profile?.invite_code };
}

/** 把本机暂存的推荐人邀请码绑到当前账号并发奖 */
export async function bindPendingReferral(): Promise<{ bound: boolean; message: string }> {
  const code = readPendingReferralCode();
  if (!code) return { bound: false, message: '' };
  const { data, error } = await supabase.rpc('referral_bind', { _invite_code: code });
  if (error) {
    console.error('[referral] referral_bind 失败:', error.code, error.message);
    return { bound: false, message: '邀请码核销失败，请稍后重试' };
  }
  const row = firstRow<{ ok?: boolean; message?: string | null }>(data);
  const ok = row?.ok === true;
  console.log('[referral] bind', { code, ok, message: row?.message });
  if (ok) clearPendingReferralCode();
  return { bound: ok, message: row?.message ?? (ok ? '邀请码已生效' : '邀请码未能生效') };
}

/** 手动填写邀请码（个人中心补录，服务端仍会校验是否新注册账号） */
export async function bindReferralCode(code: string): Promise<{ bound: boolean; message: string }> {
  const { data, error } = await supabase.rpc('referral_bind', { _invite_code: code.trim().toUpperCase() });
  if (error) {
    console.error('[referral] referral_bind 失败:', error.code, error.message);
    return { bound: false, message: '提交失败，请稍后重试' };
  }
  const row = firstRow<{ ok?: boolean; message?: string | null }>(data);
  const ok = row?.ok === true;
  if (ok) clearPendingReferralCode();
  return { bound: ok, message: row?.message ?? (ok ? '邀请码已生效' : '邀请码未能生效') };
}

export interface UseReferral {
  inviteCode: string | null;
  inviteCodeFailed: boolean;
  stats: { inviteCount: number } | null;
  loading: boolean;
  refresh: () => void;
}

export function useReferral(userId: string | null): UseReferral {
  const codeQuery = useQuery({
    queryKey: ['my-invite-code', userId],
    enabled: Boolean(userId),
    queryFn: fetchMyInviteCode,
  });
  const statsQuery = useQuery({
    queryKey: ['my-referral-stats', userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_referral_stats');
      if (error) throw error;
      const row = firstRow<{ invite_count?: number | string }>(data);
      return { inviteCount: Number(row?.invite_count ?? 0) };
    },
  });
  return {
    inviteCode: codeQuery.data?.code ?? null,
    inviteCodeFailed: codeQuery.isError || Boolean(codeQuery.data?.failed),
    stats: statsQuery.data ?? null,
    loading: codeQuery.isLoading,
    refresh: () => { void codeQuery.refetch(); void statsQuery.refetch(); },
  };
}

/** 分享链接直达注册页，保留邀请参数。 */
export function buildShareLink(inviteCode: string | null): string {
  if (!inviteCode) return '';
  const base = `${window.location.origin}/register`;
  return `${base}?ref=${inviteCode}`;
}

/** 结算页使用的可用奖励券（含门槛与面额，抵扣金额由服务端 order_create 复核） */
export interface RewardCoupon {
  code: string;
  amount: number;
  min_amount: number;
}

/** 我的可用奖励券列表（供结算页选券） */
export function useMyRewardCoupons(userId: string | null): { coupons: RewardCoupon[]; loading: boolean } {
  const [coupons, setCoupons] = useState<RewardCoupon[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!userId) { setCoupons([]); return; }
    let alive = true;
    setLoading(true);
    supabase.from('referral_rewards')
      .select('code,amount,min_amount')
      .eq('inviter_id', userId)
      .eq('status', 'available')
      .order('amount', { ascending: false })
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) console.error('[referral] 读取可用券失败:', error.code, error.message);
        else setCoupons((data ?? []) as RewardCoupon[]);
        setLoading(false);
      });
    return () => { alive = false; };
  }, [userId]);

  return { coupons, loading };
}

/** 从券列表里挑一张满足门槛且面额最大的；不满足返回 null */
export function pickBestCoupon(coupons: RewardCoupon[], total: number): RewardCoupon | null {
  return coupons.find((c) => total >= c.min_amount) ?? null;
}

/** 活动规则默认模板（后台未自定义 rules_text 时展示） */
