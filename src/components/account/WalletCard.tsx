import { useState } from 'react';
import { PiggyBank, Loader2, ArrowDownLeft, ArrowUpRight, RotateCcw, History, RefreshCw, AlertTriangle } from 'lucide-react';
import { useMyWallet } from '@/lib/wallet';
import type { WalletTx } from '@/lib/types';

const KIND_META: Record<WalletTx['kind'], { label: string; icon: typeof ArrowDownLeft; positive: boolean }> = {
  recharge: { label: '充值到账', icon: ArrowDownLeft, positive: true },
  spend: { label: '余额消费', icon: ArrowUpRight, positive: false },
  unfreeze: { label: '缺货退回', icon: RotateCcw, positive: true },
  refund: { label: '管理员退款', icon: RotateCcw, positive: true },
  admin_adjust: { label: '账户调整', icon: ArrowDownLeft, positive: true },
};

function fmtTime(iso: string) {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function WalletCard() {
  const { data: wallet, isLoading, isError, refetch } = useMyWallet(true);
  const [showAll, setShowAll] = useState(false);

  if (isLoading) {
    return (
      <div className="rounded-xl border border-border bg-card p-5" aria-busy="true">
        <div className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 size={15} className="animate-spin text-primary" />正在读取钱包…</div>
        <div className="mt-3 h-20 animate-pulse rounded-lg bg-surface-2" />
      </div>
    );
  }

  if (isError || !wallet) {
    return (
      <div className="rounded-xl border border-warning/30 bg-card p-5">
        <div className="flex items-start gap-3">
          <AlertTriangle size={17} className="mt-0.5 shrink-0 text-warning" />
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-bold text-foreground">我的钱包暂时无法加载</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">余额和流水暂时无法读取，请重试。</p>
            <button type="button" onClick={() => { void refetch(); }} className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-xs font-semibold text-foreground transition-colors hover:border-primary/50">
              <RefreshCw size={12} /> 重新加载钱包
            </button>
          </div>
        </div>
      </div>
    );
  }

  const txs = showAll ? wallet.transactions : wallet.transactions.slice(0, 5);

  return (
    <div className="glow-frame rounded-xl border border-primary/25 bg-card p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="inline-flex items-center gap-2 text-sm font-bold text-foreground">
          <PiggyBank size={15} className="text-primary" /> 我的钱包
        </h2>
        <span className="text-right text-[11px] text-muted-foreground">余额与流水</span>
      </div>

      <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-border bg-surface p-3 text-center sm:gap-3 sm:p-4">
        <div>
          <p className="text-[11px] text-muted-foreground">可用余额</p>
          <p className="price-tag mt-1 break-all text-lg sm:text-xl"><span className="currency">¥</span>{wallet.available.toFixed(2)}</p>
        </div>
        <div>
          <p className="text-[11px] text-muted-foreground">累计充值</p>
          <p className="mt-1 break-all font-mono text-base font-semibold text-foreground sm:text-lg">¥{wallet.total_recharged.toFixed(2)}</p>
        </div>
        <div>
          <p className="text-[11px] text-muted-foreground">累计消费</p>
          <p className="mt-1 break-all font-mono text-base font-semibold text-foreground sm:text-lg">¥{wallet.total_spent.toFixed(2)}</p>
        </div>
      </div>

      <p className="mt-3 text-xs text-muted-foreground">当前商城通过支付宝和微信支付完成结算。</p>

      {wallet.transactions.length > 0 && (
        <div className="mt-4 border-t border-border pt-3">
          <p className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground"><History size={12} /> 最近流水</p>
          <ul className="space-y-2">
            {txs.map((t) => {
              const meta = KIND_META[t.kind] ?? KIND_META.recharge;
              const Icon = meta.icon;
              return (
                <li key={t.id} className="flex items-center justify-between gap-3 text-xs">
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <Icon size={13} className={meta.positive ? 'text-success' : 'text-warning'} />
                    <span className="shrink-0 text-foreground">{meta.label}</span>
                    <span className="truncate text-muted-foreground">{t.note ?? t.order_id ?? ''}</span>
                  </span>
                  <span className="shrink-0 text-right">
                    <span className={`font-mono font-semibold ${meta.positive ? 'text-success' : 'text-foreground'}`}>{meta.positive ? '+' : ''}{Number(t.amount).toFixed(2)}</span>
                    <span className="ml-2 text-[10px] text-muted-foreground">{fmtTime(t.created_at)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          {wallet.transactions.length > 5 && <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-2 text-[11px] text-primary hover:underline">{showAll ? '收起' : `查看全部 ${wallet.transactions.length} 条`}</button>}
        </div>
      )}
    </div>
  );
}
