import { createFileRoute } from '@tanstack/react-router';
import { CheckoutPage } from '@/pages/CheckoutPage';
export const Route = createFileRoute('/_layout/checkout/$id')({
  validateSearch: (search: Record<string, unknown>) => {
    const qty = Number(search.qty);
    return { qty: Number.isInteger(qty) && qty >= 1 && qty <= 2147483647 ? qty : undefined };
  },
  component: CheckoutPage,
});
