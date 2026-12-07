revoke all on schema net from public,anon,authenticated;

alter table private.wecom_order_outbox
  add column net_request_id bigint,
  add column net_requested_at timestamptz,
  add column last_error text;

create function public.wecom_dispatch_orders(_order_id text default null) returns integer
language plpgsql security definer set search_path='' as $$
declare
  webhook text;
  item record;
  req bigint;
  accepted boolean;
  code text;
  dispatched integer := 0;
begin
  for item in
    select q.order_id,q.attempts,r.status_code,r.content,r.timed_out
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
    where order_id=item.order_id;
  end loop;

  select decrypted_secret into webhook
    from vault.decrypted_secrets where name='wecom_order_webhook' limit 1;
  if webhook is null or webhook !~ '^https://qyapi[.]weixin[.]qq[.]com/cgi-bin/webhook/send[?]key=[0-9A-Fa-f-]{36}$' then
    return 0;
  end if;

  for item in
    select q.order_id,o.product_snapshot->>'title' as title,o.quantity,o.amount,o.created_at
    from private.wecom_order_outbox q join public.orders o on o.id=q.order_id
    where q.sent_at is null and q.net_request_id is null and q.next_attempt_at<=now()
      and (_order_id is null or q.order_id=_order_id)
    order by q.next_attempt_at,q.order_id limit 5 for update of q skip locked
  loop
    req:=net.http_post(url:=webhook,body:=jsonb_build_object('msgtype','text','text',jsonb_build_object(
      'content',concat_ws(chr(10),'智核商城 · 新订单',item.order_id,to_char(item.created_at at time zone 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS'),
       left(coalesce(item.title,'商品'),180)||' × '||item.quantity::text,'订单金额 ¥'||to_char(item.amount,'FM999999999990.00'))
    )),headers:='{"Content-Type":"application/json"}'::jsonb,timeout_milliseconds:=10000);
    update private.wecom_order_outbox set net_request_id=req,net_requested_at=now(),attempts=attempts+1
      where order_id=item.order_id;
    dispatched:=dispatched+1;
  end loop;
  return dispatched;
end;
$$;

revoke execute on function public.wecom_dispatch_orders(text) from public,anon,authenticated;
grant execute on function public.wecom_dispatch_orders(text) to service_role;
revoke execute on function public.wecom_claim_new_orders(text),public.wecom_complete_order(text,integer,boolean) from service_role;
update private.wecom_order_outbox set next_attempt_at=now() where sent_at is null;
