import { useDaylight } from '@/lib/store-theme';
import { StoreHelp } from '@/components/StoreHelp';
import { useEffect, useState } from 'react';
import { useAuthSession } from '@/hooks/use-auth-session';
import { guestDeviceTag } from '../../shared/guest-device.js';
import { purchaseDevice } from '@/lib/device-fingerprint';
import { supabase } from '@/supabase/client';
import { createFileRoute, Outlet } from '@tanstack/react-router';
import { BrandImage } from '@/components/BrandLogo';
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
  useEffect(() => {
    if (loading) return;
    let disposed = false;
    let blocked = false;
    let active: AbortController | undefined;
    let retryTimer: number | undefined;
    let failures = 0;
    const approval = document.head.querySelector<HTMLMetaElement>('meta[name="store-guest"]');
    approval?.remove();

    function retryLater() {
      if (disposed || blocked) return;
      setCheck(previous => previous.identity === identity && previous.status === 200
        ? previous : { identity, status: 503 });
      const delay = Math.min(15000, 600 * 2 ** Math.min(failures++, 5)) + Math.random() * 250;
      retryTimer = window.setTimeout(() => {
        retryTimer = undefined;
        void verify();
      }, delay);
    }

    async function verify(initial = false) {
      if (disposed || blocked || active || retryTimer !== undefined) return;
      if (navigator.onLine === false) { retryLater(); return; }
      const controller = new AbortController();
      active = controller;
      const timeout = window.setTimeout(() => controller.abort(), 5000);
      let status = 503;
      try {
        const [{data:{session}, error}, device] = await Promise.all([
          supabase.auth.getSession(), purchaseDevice(initial ? approval?.dataset.seed : undefined),
        ]);
        if (disposed) return;
        if (error || (session?.user.id ?? 'guest') !== identity) throw new Error('Session changed');
        // Only reuse the current document's edge decision once, for the same anonymous
        // device. Login, focus, restored pages and local/cookie mismatches revalidate.
        if (initial && !session && approval?.content && performance.now() < 15000 &&
            crypto.subtle && await guestDeviceTag(device).catch(() => null) === approval.content) {
          status = 200;
        } else {
          const response = await fetch('/api/zpay/site-access', {signal:controller.signal, cache:'no-store',
            headers:{'X-Purchase-Device':device,...(session ? {Authorization:'Bearer '+session.access_token} : {})}});
          if (response.status === 403) status = 403;
          else if (response.status === 200 && (await response.json())?.ok === true) status = 200;
        }
      } catch {
        // A failed check cannot grant access. Only retry this read, never an order or a payment.
      } finally {
        window.clearTimeout(timeout);
        active = undefined;
      }
      if (disposed) return;
      if (status === 503) { retryLater(); return; }
      failures = 0;
      blocked = status === 403;
      if (status === 200 && !performance.getEntriesByName('store:access-ready').length) {
        performance.mark('store:access-ready');
      }
      setCheck({identity, status});
    }

    function resume() {
      if (document.hidden || blocked || active) return;
      window.clearTimeout(retryTimer);
      retryTimer = undefined;
      void verify();
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) resume();
    }
    void verify(true);
    window.addEventListener('pageshow', restore);
    window.addEventListener('focus', resume);
    window.addEventListener('online', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      disposed = true;
      active?.abort();
      window.clearTimeout(retryTimer);
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('focus', resume);
      window.removeEventListener('online', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [identity, loading]);
  if (!loading && check.identity === identity && check.status === 403) return <main className="p-6">当前访问已被限制</main>;
  if (loading || check.identity !== identity || check.status !== 200) return (
    <div data-theme={day ? "day" : undefined} className="storefront-shell min-h-screen" aria-busy="true" aria-label="智核商店">
      <div className="mx-auto flex h-[76px] max-w-7xl items-center gap-3 px-4 sm:px-6 lg:px-8" aria-hidden="true">
        <BrandImage size={42} rounded="full" className="store-brand-mark" />
        <span className="text-lg font-bold">智核商店</span>
      </div>
      {check.identity === identity && check.status === 503 && (
        <p role="status" className="px-4 py-12 text-center text-sm text-muted-foreground">网络连接不稳定，正在自动重连…</p>
      )}
    </div>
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
