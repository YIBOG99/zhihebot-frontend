import { createFileRoute, Outlet } from '@tanstack/react-router';
import { SiteHeader } from '@/components/SiteHeader';
import { SiteFooter } from '@/components/SiteFooter';
import { AnnouncementDialog } from '@/components/AnnouncementDialog';

export const Route = createFileRoute('/_layout')({
  component: () => (
    <div className="storefront-shell min-h-screen">
      <SiteHeader />
      <Outlet />
      <SiteFooter />
      <AnnouncementDialog />
    </div>
  ),
});
