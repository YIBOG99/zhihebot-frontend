alter table private.wecom_order_outbox
  add column stage smallint not null default 1 check (stage between 1 and 4),
  add column occurred_at timestamptz,
  add column event_amount numeric,
  add column event_channel text,
  drop constraint wecom_order_outbox_pkey,
  add primary key (order_id,stage);

create or replace function private.queue_new_order_wecom() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into private.wecom_order_outbox(order_id,occurred_at,event_amount,event_channel)
  values(new.id,new.created_at,new.amount,new.payment_method) on conflict do nothing;
  return new;
end;
$$;

create function private.queue_order_lifecycle_wecom() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if (new.payment_status='confirmed' or new.paid_at is not null)
    and not coalesce(old.payment_status='confirmed' or old.paid_at is not null,false) then
    insert into private.wecom_order_outbox(order_id,stage,occurred_at,event_amount,event_channel)
    values(new.id,2,coalesce(new.paid_at,now()),new.amount,new.payment_method) on conflict do nothing;
  end if;
  if new.status='completed' and old.status is distinct from new.status then
    if new.card_secret is not null or new.delivery_text is not null then
      insert into private.wecom_order_outbox(order_id,stage,occurred_at,event_amount,event_channel)
      values(new.id,3,now(),new.amount,new.payment_method) on conflict do nothing;
    end if;
    insert into private.wecom_order_outbox(order_id,stage,occurred_at,event_amount,event_channel)
    values(new.id,4,now(),new.amount,new.payment_method) on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function private.queue_order_lifecycle_wecom() from public,anon,authenticated;
create trigger queue_order_lifecycle_wecom after update of status,payment_status,paid_at on public.orders
for each row execute function private.queue_order_lifecycle_wecom();

create or replace function public.wecom_dispatch_orders(_order_id text default null) returns integer
language plpgsql security definer set search_path='' as $$
declare
  webhook text;
  item record;
  req bigint;
  message text;
  accepted boolean;
  code text;
  dispatched integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Service role required' using errcode='42501';
  end if;
  for item in
    select q.order_id,q.stage,q.attempts,r.status_code,r.content,r.timed_out
    from private.wecom_order_outbox q
    left join net._http_response r on r.id=q.net_request_id
    where q.sent_at is null and q.net_request_id is not null
      and (r.id is not null or q.net_requested_at < now() - interval '2 minutes')
    order by q.net_requested_at limit 50 for update of q skip locked
  loop
    code := null;
    begin
      if item.status_code between 200 and 299 and item.content is not null then
        code := item.content::jsonb->>'errcode';
      end if;
    exception when invalid_text_representation then
      code := null;
    end;
    accepted := coalesce(code='0',false);
    update private.wecom_order_outbox set
      net_request_id=null,net_requested_at=null,
      sent_at=case when accepted then now() end,
      last_error=case when accepted then null
        when code ~ '^-?[0-9]{1,10}$' then 'WECOM_'||code
        when item.timed_out then 'TIMEOUT'
        when item.status_code is not null then 'HTTP_'||item.status_code::text
        else 'NO_RESPONSE' end,
      next_attempt_at=now()+make_interval(secs=>least(3600,30*power(2,least(item.attempts,7))))
    where order_id=item.order_id and stage=item.stage;
  end loop;

  select decrypted_secret into webhook
    from vault.decrypted_secrets where name='wecom_order_webhook' limit 1;
  if webhook is null or webhook !~ '^https://qyapi[.]weixin[.]qq[.]com/cgi-bin/webhook/send[?]key=[0-9A-Fa-f-]{36}$' then
    return 0;
  end if;

  for item in
    select q.order_id,q.stage,o.product_snapshot->>'title' as title,o.quantity,
      coalesce(q.event_amount,o.amount) as amount,coalesce(q.occurred_at,o.created_at) as occurred_at,
      case when q.occurred_at is null then o.payment_method else q.event_channel end as channel,
      case when o.contact_email is not null then left(o.contact_email,1)||'***@'||left(split_part(o.contact_email,'@',2),100) end as masked_email,
      case when o.contact_phone is not null then '***'||right(o.contact_phone,4) end as masked_phone,
      case when family(m.ip)=4 then network(set_masklen(m.ip,24))::text
           when family(m.ip)=6 then network(set_masklen(m.ip,48))::text end as network_prefix,
      m.country,m.region,m.city,
      coalesce(o.is_recharge,false) as recharge
    from private.wecom_order_outbox q join public.orders o on o.id=q.order_id
    left join public.order_client_meta m on m.order_id=o.id
    where q.sent_at is null and q.net_request_id is null and q.next_attempt_at<=now()
      and (_order_id is null or q.order_id=_order_id)
      and not exists (
        select 1 from private.wecom_order_outbox prior
        where prior.order_id=q.order_id and prior.stage<q.stage and prior.sent_at is null
      )
    order by q.next_attempt_at,q.order_id,q.stage limit 10 for update of q skip locked
  loop
    message := concat_ws(chr(10),
      case item.stage when 1 then '🔵 新订单 · 待付款' when 2 then '🟡 已付款 · 收款已确认'
        when 3 then '🟣 已发货 · 交付内容已就绪' else '🟢 订单已完成' end,
      '订单号：'||item.order_id,
      '商品：'||left(coalesce(item.title,case when item.recharge then '钱包充值' else '商品' end),180)||' × '||item.quantity,
      (case when item.stage=1 then '下单金额：¥' else '订单金额：¥' end)||to_char(item.amount,'FM999999999990.00'),
      '支付渠道：'||case item.channel when 'zpay_alipay1' then '支付宝1' when 'zpay_alipay2' then '支付宝2'
        when 'zpay_wechat' then '微信支付' when 'alipay' then '支付宝1' when 'alipay_qr' then '支付宝2'
        when 'alipay_manual' then '支付宝3' when 'wechat' then '微信支付' when 'usdt' then 'USDT'
        when 'balance' then '钱包余额' else '未记录' end,
      '客户：'||coalesce(nullif(concat_ws(' / ',item.masked_email,item.masked_phone),''),'未记录'),
      'IP 网段：'||coalesce(item.network_prefix,'未记录')||coalesce('（'||nullif(concat_ws(' · ',left(item.country,40),left(item.region,60),left(item.city,60)),'')||'）',''),
      '时间：'||to_char(item.occurred_at at time zone 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS')||'（UTC+8）',
      case item.stage when 2 then '备注：等待交付。' when 3 then '备注：可在后台查看交付详情。' end
    );
    req:=net.http_post(url:=webhook,body:=jsonb_build_object('msgtype','text','text',jsonb_build_object(
      'content', message
    )),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=10000);
    update private.wecom_order_outbox set net_request_id=req,net_requested_at=now(),attempts=attempts+1
      where order_id=item.order_id and stage=item.stage;
    dispatched:=dispatched+1;
  end loop;
  return dispatched;
end;
$$;


revoke all on function public.wecom_dispatch_orders(text) from public,anon,authenticated;
grant execute on function public.wecom_dispatch_orders(text) to service_role;
