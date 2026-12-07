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

alter table private.delivery_email_outbox add column queued_at timestamptz;
update private.delivery_email_outbox q set queued_at=o.updated_at
from public.orders o where o.id=q.order_id;
alter table private.delivery_email_outbox alter column queued_at set default now();

create function public.claim_delivery_emails_v2()
returns table(order_id text,lease integer,recipient text,title text,body text,redeem_url text,
  quantity integer,amount numeric,payment_method text,delivered_at timestamptz)
language sql security definer set search_path='' as $$
  with claimed as (
    select * from public.claim_delivery_emails()
  )
  select c.order_id,c.lease,c.recipient,c.title,c.body,c.redeem_url,
    o.quantity,o.amount,o.payment_method,coalesce(q.queued_at,o.updated_at,o.created_at)
  from claimed c join public.orders o on o.id=c.order_id
  join private.delivery_email_outbox q on q.order_id=c.order_id;
$$;
revoke all on function public.claim_delivery_emails_v2() from public,anon,authenticated;
grant execute on function public.claim_delivery_emails_v2() to service_role;

