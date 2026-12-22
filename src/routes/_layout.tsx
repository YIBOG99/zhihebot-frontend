import { useDaylight } from '@/lib/store-theme';
import { StoreHelp } from '@/components/StoreHelp';
import { useEffect, useState } from 'react';
import { useAuthSession } from '@/hooks/use-auth-session';
import { purchaseDevice } from '@/lib/device-fingerprint';
import { supabase } from '@/supabase/client';
import { createFileRoute, Outlet } from '@tanstack/react-router';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { AnnouncementDialog } from '@/components/AnnouncementDialog';

export const Route = createFileRoute('/_layout')({
  component: StoreLayout,
});

function StoreLayout() {
  const day = useDaylight();
  const {user, loading} = useAuthSession();
  const identity = user?.id ?? 'guest';
  const [check, setCheck] = useState({identity:'', status:0});
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (loading) return;
    let disposed = false;
    let active: AbortController | undefined;
    let retryTimer: number | undefined;
    let retried = false;
    async function verify() {
      if (disposed || active || retryTimer !== undefined) return;
      const controller = new AbortController();
      active = controller;
      const timeout = window.setTimeout(() => controller.abort(), 6000);
      let status = 503;
      try {
        const [{data:{session}, error}, device] = await Promise.all([supabase.auth.getSession(), purchaseDevice()]);
        if (disposed) return;
        if (error || (session?.user.id ?? 'guest') !== identity) throw new Error('Session changed');
        const response = await fetch('/api/zpay/site-access', {signal:controller.signal, cache:'no-store',
          headers:{'X-Purchase-Device':device,...(session ? {Authorization:'Bearer '+session.access_token} : {})}});
        if (response.status === 200) {
          if ((await response.json())?.ok === true) status = 200;
        } else status = response.status;
      } catch {
        // Connectivity errors and timeouts must never count as permission.
      } finally {
        window.clearTimeout(timeout);
        active = undefined;
      }
      if (disposed) return;
      if ((status >= 500 || status === 408) && !retried) {
        retried = true;
        retryTimer = window.setTimeout(() => { retryTimer = undefined; void verify(); }, 450);
        return;
      }
      retried = false;
      setCheck({identity,status});
    }
    void verify();
    window.addEventListener('focus', verify);
    window.addEventListener('online', verify);
    return () => {
      disposed = true;
      active?.abort();
      window.clearTimeout(retryTimer);
      window.removeEventListener('focus',verify);
      window.removeEventListener('online',verify);
    };
  }, [identity,loading,retry]);
  if (loading || check.identity !== identity || !check.status) return (
    <div data-theme={day ? "day" : undefined} className="storefront-shell min-h-screen" aria-busy="true" aria-label="智核商店">
      <div className="mx-auto flex h-[76px] max-w-7xl items-center gap-3 px-4 sm:px-6 lg:px-8" aria-hidden="true">
        <img src="/brand-shop-192.webp" width="42" height="42" alt="" className="rounded-full" />
        <span className="text-lg font-bold">智核商店</span>
      </div>
    </div>
  );
  if (check.status === 403) return <main className="p-6">当前访问已被限制</main>;
  if (check.status !== 200) return (
    <main data-theme={day ? 'day' : undefined} className="storefront-shell grid min-h-screen place-items-center p-6">
      <div className="text-center">
        <h1 className="text-xl font-bold">暂时无法完成访问校验</h1>
        <p className="mt-2 text-sm text-muted-foreground" role="alert">请检查网络连接后重试。</p>
        <button type="button" className="mt-5 rounded-xl bg-primary px-6 py-3 font-semibold text-primary-foreground"
          onClick={() => { setCheck({identity:'',status:0}); setRetry(value => value + 1); }}>重新连接</button>
      </div>
    </main>
  );
  return (
    <div data-theme={day ? "day" : undefined} className="storefront-shell min-h-screen">
      <SiteHeader />
      <Outlet />
      <SiteFooter />
      <StoreHelp />
      <AnnouncementDialog />
    </div>
  );
}
