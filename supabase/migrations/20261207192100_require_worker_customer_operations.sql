-- Apply after the Worker and storefront are serving the new same-origin endpoints.
revoke execute on function public.fresh_order_lookup(text,text,text),
  public.create_wallet_recharge(numeric), public.order_pay_with_balance(text)
from public,anon,authenticated;

-- Customer order history and resume now use the same guarded Worker entry point.
drop policy users_select_own_orders on public.orders;
drop policy customer_read_own_zpay_transaction on public.zpay_transactions;
