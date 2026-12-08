import { createFileRoute } from '@tanstack/react-router';
import { AdminPage } from '@/pages/AdminPage';
export const Route = createFileRoute('/admin')({
  validateSearch: (search): { tab?: string } => typeof search.tab === 'string' ? { tab: search.tab } : {},
  component: AdminPage,
});
