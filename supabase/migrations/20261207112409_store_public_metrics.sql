create function public.store_public_metrics() returns jsonb
language sql stable security definer set search_path = ''
as $$
  with active_products as (
    select id, fulfillment_mode from public.products where is_active
  ),
  order_totals as (
    select product_id, sum(quantity) as units,
      count(*) filter (where payment_status = 'confirmed' or paid_at is not null) as paid
    from public.orders
    where is_recharge is not true
    group by product_id
  )
  select jsonb_build_object(
    'active_products', (select count(*) from active_products),
    'available_stock', (
      select count(*) from public.card_secrets as cards
      join active_products as products on products.id = cards.product_id
      where products.fulfillment_mode = 'card' and cards.status = 'unused' and cards.order_id is null
    ),
    'completed_orders', (select coalesce(sum(paid), 0) from order_totals),
    'product_sales', (
      select coalesce(jsonb_object_agg(products.id, coalesce(totals.units, 0)), '{}'::jsonb)
      from active_products as products left join order_totals as totals on totals.product_id = products.id
    )
  );
$$;

create function public.admin_product_order_units(_product_id text) returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(quantity), 0) from public.orders
  where product_id = _product_id and is_recharge is not true
    and public.has_role(auth.uid(), 'admin');
$$;

revoke all on function public.store_public_metrics() from public, anon, authenticated;
grant execute on function public.store_public_metrics() to anon, authenticated;
revoke all on function public.admin_product_order_units(text) from public, anon, authenticated;
grant execute on function public.admin_product_order_units(text) to authenticated;
