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
  useEffect(() => {
    if (loading) return;
    const controller = new AbortController();
    async function verify() {
      try {
        const [{data:{session}}, device] = await Promise.all([supabase.auth.getSession(), purchaseDevice()]);
        const response = await fetch('/api/zpay/site-access', {signal:controller.signal, cache:'no-store',
          headers:{'X-Purchase-Device':device,...(session ? {Authorization:'Bearer '+session.access_token} : {})}});
        if (!controller.signal.aborted) setCheck({identity,status:response.status});
      } catch {
        if (!controller.signal.aborted) setCheck({identity,status:503});
      }
    }
    void verify();
    window.addEventListener('focus', verify);
    return () => {controller.abort();window.removeEventListener('focus',verify);};
  }, [identity,loading]);
  if (loading || check.identity !== identity) return (
    <div data-theme={day ? "day" : undefined} className="storefront-shell min-h-screen" aria-busy="true" aria-label="智核商店">
      <div className="mx-auto flex h-[76px] max-w-7xl items-center gap-3 px-4 sm:px-6 lg:px-8" aria-hidden="true">
        <img src="/brand-shop-192.webp" width="42" height="42" alt="" className="rounded-full" />
        <span className="text-lg font-bold">智核商店</span>
      </div>
    </div>
  );
  if (check.status !== 200) return <main className="p-6">{check.status === 403 ? '当前访问已被限制' : '访问校验暂时不可用，请刷新重试'}</main>;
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
