// 支付时限倒计时横幅：按服务端提供的 expires_at 计算剩余时间。
// 行内渲染，不使用任何浮层（微信内置浏览器里浮层点击不可靠）。
import { useEffect, useRef, useState } from 'react';
import { Clock, TimerOff } from 'lucide-react';

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function fmt(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

export function PayCountdownBar({
  expiresAt,
  onExpired,
  compact = false,
}: {
  /** 服务端下发的截止时刻 ISO 串；为空表示老订单不限时，整条横幅不渲染 */
  expiresAt?: string | null;
  /** 归零回调（仅触发一次），父级据此停止轮询并切超时视图 */
  onExpired?: () => void;
  compact?: boolean;
}) {
  const target = expiresAt ? new Date(expiresAt).getTime() : NaN;
  const [remain, setRemain] = useState(() => (expiresAt ? target - Date.now() : 0));
  const onExpiredRef = useRef(onExpired);
  onExpiredRef.current = onExpired;
  useEffect(() => {
    if (!Number.isFinite(target)) return;
    let timer: number | undefined;
    function tick() {
      const left = target - Date.now();
      setRemain(left);
      if (left <= 0) {
        onExpiredRef.current?.();
        return;
      }
      timer = window.setTimeout(tick, Math.min(1000, left));
    }
    tick();
    return () => window.clearTimeout(timer);
  }, [target]);

  if (!expiresAt || Number.isNaN(target)) return null;

  const expired = remain <= 0;
  if (compact) {
    return <span className="text-warning tabular-nums">{expired ? '支付时限已过' : `剩余支付时间 ${fmt(remain)}`}</span>;
  }
  const urgent = !expired && remain < 60_000;
  const warn = !expired && remain < 5 * 60_000;

  const tone = expired
    ? 'border-danger/40 bg-danger/10 text-danger'
    : urgent
      ? 'border-danger/40 bg-danger/5 text-danger countdown-pulse'
      : warn
        ? 'border-warning/40 bg-warning/5 text-warning'
        : 'border-border bg-surface-2/60 text-muted-foreground';

  return (
    <div className={`mt-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-3 transition-colors ${tone}`}>
      <span className="inline-flex min-w-0 items-center gap-2 text-xs">
        {expired ? <TimerOff size={14} className="shrink-0" /> : <Clock size={14} className="shrink-0" />}
        <span className="truncate">
          {expired ? '支付时限已过' : '请在剩余时间内完成付款'}
        </span>
      </span>
      <span className={`shrink-0 font-mono text-lg font-bold tabular-nums ${expired ? 'line-through opacity-60' : ''}`}>
        {expired ? '00:00' : fmt(remain)}
      </span>
    </div>
  );
}
