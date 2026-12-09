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
  const {user, loading} = useAuthSession();
  const identity = user?.id ?? 'guest';
  const [check, setCheck] = useState({identity:'', status:0});
  useEffect(() => {
    if (loading) return;
    const controller = new AbortController();
    async function verify() {
      try {
        const {data:{session}} = await supabase.auth.getSession();
        const device = await purchaseDevice();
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
  if (loading || check.identity !== identity) return <main className="p-6" role="status">正在加载商店…</main>;
  if (check.status !== 200) return <main className="p-6">{check.status === 403 ? '当前访问已被限制' : '访问校验暂时不可用，请刷新重试'}</main>;
  return (
    <div className="storefront-shell min-h-screen">
      <SiteHeader />
      <Outlet />
      <SiteFooter />
      <AnnouncementDialog />
    </div>
  );
}
