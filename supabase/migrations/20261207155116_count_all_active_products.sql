create or replace function public.store_public_metrics() returns jsonb
language sql stable security definer set search_path = ''
as $$
  with order_totals as (
    select product_id, sum(quantity) as units,
      count(*) filter (where payment_status='confirmed' or paid_at is not null) as paid
    from public.orders where is_recharge is not true group by product_id
  )
  select jsonb_build_object(
    'active_products', (select count(*) from public.products where is_active),
    'display_sales_base', (select coalesce(sum(sold_base),0) from public.products),
    'completed_orders', (select coalesce(sum(paid),0) from order_totals),
    'product_sales', (
      select coalesce(jsonb_object_agg(p.id,coalesce(t.units,0)),'{}'::jsonb)
      from public.products p left join order_totals t on t.product_id=p.id where p.is_active
    )
  );
$$;
