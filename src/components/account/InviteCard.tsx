import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Link2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { bindReferralCode, buildShareLink, type UseReferral } from '@/lib/referral';
import { copyDeliveryText } from '@/components/DeliveryPanel';

export function InviteCard({ referral }: { referral: UseReferral }) {
  const { inviteCode, inviteCodeFailed, stats, loading, refresh } = referral;
  const [input, setInput] = useState('');
  const [binding, setBinding] = useState(false);
  const link = buildShareLink(inviteCode);

  const [copied, setCopied] = useState<string>();
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(feedbackTimer.current), []);

  async function copy(value: string) {
    if (!await copyDeliveryText(value)) { toast.error('复制失败，请手动复制'); return; }
    clearTimeout(feedbackTimer.current);
    setCopied(value);
    feedbackTimer.current = setTimeout(() => setCopied(undefined), 2000);
  }

  async function bind(event: React.FormEvent) {
    event.preventDefault();
    if (binding) return;
    setBinding(true);
    try {
      const result = await bindReferralCode(input);
      if (!result.bound) { toast.error(result.message); return; }
      toast.success(result.message);
      setInput('');
      refresh();
    } catch {
      toast.error('提交失败，请重试');
    } finally {
      setBinding(false);
    }
  }

  return (
    <div className="experience-panel invite-panel space-y-4">
      <h2 className="experience-title"><Users size={17} /> 邀请好友</h2>
      <p className="text-sm text-muted-foreground">好友通过链接注册后可绑定你的邀请。成功邀请 {stats?.inviteCount ?? '—'} 人。</p>
      {inviteCode && link ? (
        <div className="grid gap-2">
          <div className="rounded-xl border border-border bg-input p-3">
            <p className="text-xs text-muted-foreground">专属邀请码</p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <strong className="font-mono tracking-widest text-primary">{inviteCode}</strong>
              <button type="button" className="experience-quiet" aria-live="polite" onClick={() => void copy(inviteCode)}>{copied === inviteCode ? <><Check size={14} /> 已复制邀请码</> : <><Copy size={14} /> 复制邀请码</>}</button>
            </div>
          </div>
          <div className="min-w-0 rounded-xl border border-border bg-input p-3">
            <p className="text-xs text-muted-foreground">专属邀请链接</p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className="min-w-0 flex-1 break-all text-xs leading-relaxed">{link}</p>
            <button type="button" className="experience-quiet" aria-live="polite" onClick={() => void copy(link)}>{copied === link ? <><Check size={14} /> 已复制链接</> : <><Link2 size={14} /> 复制链接</>}</button>
            </div>
          </div>
        </div>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {loading ? '正在读取邀请码…' : inviteCodeFailed ? '邀请码暂时无法读取。' : '暂无邀请码。'}
          {!loading && <button type="button" className="ml-2 text-primary underline" onClick={refresh}>重试</button>}
        </p>
      )}
      <details className="rounded-xl border border-border p-3">
        <summary className="cursor-pointer text-sm">填写好友的邀请码</summary>
        <form className="mt-3 flex flex-wrap gap-2" onSubmit={bind}>
          <input value={input} onChange={(event) => setInput(event.target.value.toUpperCase())} maxLength={8}
            aria-label="好友邀请码" placeholder="8 位邀请码" className="min-w-0 flex-1 rounded-lg border border-border bg-input px-3 py-2 text-sm" />
          <button type="submit" disabled={binding || !/^[A-Z0-9]{8}$/.test(input)} className="spec-chip disabled:opacity-50">绑定邀请</button>
        </form>
        <p className="mt-2 text-xs text-muted-foreground">注册 24 小时内可绑定一次。</p>
      </details>
    </div>
  );
}
