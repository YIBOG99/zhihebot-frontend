alter table private.delivery_email_outbox
  add column generation integer not null default 0,
  add column claimed_at timestamptz,
  add column provider_id text,
  add column last_error text;

create function public.admin_delivery_email_rows(_search text default '') returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not coalesce(public.has_role(auth.uid(),'admin'),false) then raise exception '需要管理员权限' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(rows) order by rows.created_at desc) from (
    select o.id as order_id,o.created_at,o.product_snapshot->>'title' as title,o.contact_email as recipient,
      coalesce(q.attempts,0) as attempts,q.sent_at,q.last_error,q.next_attempt_at,q.provider_id,
      case when q.sent_at is not null then 'accepted'
           when q.claimed_at>now()-interval '2 minutes' and q.last_error is null then 'sending'
           when q.last_error is not null then 'failed'
           when q.order_id is not null then 'queued'
           when coalesce(c.email_delivery,false) is false then 'disabled'
           when o.contact_email is null or o.status='closed' then 'unavailable'
           else 'waiting' end as state,
      (coalesce(c.email_delivery,false) and o.status='completed' and o.contact_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
        and coalesce(o.delivery_text,o.card_secret) is not null
        and (q.sent_at is not null or q.last_error is not null or q.order_id is null)
        and (q.claimed_at is null or q.claimed_at<now()-interval '2 minutes')) as can_resend
    from public.orders o
    left join private.order_delivery_config c on c.order_id=o.id
    left join private.delivery_email_outbox q on q.order_id=o.id
    where o.is_recharge is not true
      and (btrim(coalesce(_search,''))='' or strpos(lower(o.id),lower(left(btrim(_search),100)))>0)
    order by o.created_at desc limit 100
  ) rows),'[]'::jsonb);
end;
$$;

create function public.admin_requeue_delivery_email(_order_id text) returns boolean
language plpgsql security definer set search_path='' as $$
declare changed text;
begin
  if not coalesce(public.has_role(auth.uid(),'admin'),false) then raise exception '需要管理员权限' using errcode='42501'; end if;
  insert into private.delivery_email_outbox as q(order_id,queued_at,next_attempt_at)
    select o.id,o.updated_at,now() from public.orders o join private.order_delivery_config c on c.order_id=o.id
    where o.id=_order_id and c.email_delivery and o.is_recharge is not true and o.status='completed'
      and o.contact_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' and coalesce(o.delivery_text,o.card_secret) is not null
    on conflict(order_id) do update set
      generation=q.generation+case when q.sent_at is not null then 1 else 0 end,
      attempts=0,next_attempt_at=now(),claimed_at=null,sent_at=null,provider_id=null,last_error=null
    where (q.sent_at is not null or q.last_error is not null)
      and (q.claimed_at is null or q.claimed_at<now()-interval '2 minutes')
    returning order_id into changed;
  return changed is not null;
end;
$$;

create function public.claim_delivery_emails_v3()
returns table(order_id text,lease integer,generation integer,recipient text,title text,body text,redeem_url text,
  quantity integer,amount numeric,payment_method text,delivered_at timestamptz)
language sql security definer set search_path='' as $$
  with due as (
    select q.order_id from private.delivery_email_outbox q join public.orders o on o.id=q.order_id
    where q.sent_at is null and q.next_attempt_at<=now() and q.attempts<8 and o.status='completed'
    order by q.next_attempt_at,q.order_id limit 5 for update of q skip locked
  ), claimed as (
    update private.delivery_email_outbox q set next_attempt_at=now()+interval '2 minutes',
      claimed_at=now(),attempts=q.attempts+1,last_error=null
    from due where q.order_id=due.order_id returning q.*
  )
  select o.id,c.attempts,c.generation,o.contact_email,o.product_snapshot->>'title',
   coalesce(o.delivery_text,o.card_secret),case when o.delivery_text is null then o.product_snapshot->>'redeem_url' end,
   o.quantity,o.amount,o.payment_method,coalesce(c.queued_at,o.updated_at,o.created_at)
  from claimed c join public.orders o on o.id=c.order_id;
$$;

create function public.complete_delivery_email_v3(_order_id text,_lease integer,_generation integer,_provider_id text,_error text) returns void
language sql security definer set search_path='' as $$
  update private.delivery_email_outbox
  set sent_at=case when _provider_id is not null then now() end,provider_id=left(_provider_id,120),claimed_at=null,
      last_error=case when _provider_id is null then coalesce(left(_error,60),'SEND_ERROR') end,
      next_attempt_at=now()+make_interval(secs=>least(3600,30*power(2,least(attempts,7))))
  where order_id=_order_id and attempts=_lease and generation=_generation and sent_at is null;
$$;

revoke all on function public.admin_delivery_email_rows(text),public.admin_requeue_delivery_email(text),
  public.claim_delivery_emails_v3(),public.complete_delivery_email_v3(text,integer,integer,text,text) from public,anon,authenticated;
grant execute on function public.admin_delivery_email_rows(text),public.admin_requeue_delivery_email(text) to authenticated;
grant execute on function public.claim_delivery_emails_v3(),public.complete_delivery_email_v3(text,integer,integer,text,text) to service_role;

create function public.admin_order_funnel(_start date,_end date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
  if not coalesce(public.has_role(auth.uid(),'admin'),false) then raise exception '需要管理员权限' using errcode='42501'; end if;
  if _start is null or _end is null or _end-_start not between 0 and 365 then raise exception '日期区间无效'; end if;
  with cohort as (
    select o.amount,o.created_at,coalesce(o.paid_at,o.confirmed_at) paid_at,
      coalesce(o.payment_status='confirmed' or o.paid_at is not null,false) as paid,
      (o.status='completed' or o.closed_from_status='completed') as fulfilled,
      o.status='closed' as closed
    from public.orders o where o.is_recharge is not true
      and o.created_at>=(_start::timestamp at time zone 'Asia/Shanghai')
      and o.created_at<((_end+1)::timestamp at time zone 'Asia/Shanghai')
  )
  select jsonb_build_object('created',count(*),'paid',count(*) filter(where paid),
    'fulfilled',count(*) filter(where paid and fulfilled),'closed_unpaid',count(*) filter(where closed and not paid),
    'average_ticket',round(avg(amount) filter(where paid),2),
    'median_payment_seconds',round((percentile_cont(.5) within group(order by extract(epoch from paid_at-created_at))
      filter(where paid_at>=created_at))::numeric,0))
  into result from cohort;
  return result;
end;
$$;
revoke all on function public.admin_order_funnel(date,date) from public,anon,authenticated;
grant execute on function public.admin_order_funnel(date,date) to authenticated;
