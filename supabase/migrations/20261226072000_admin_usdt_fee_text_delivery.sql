-- Keep the accepted CNY order value separate from the actual token receipt.
-- USDT uses integer millionths. A positive difference is a shortfall.
alter table private.admin_payment_evidence
  add column usdt_quoted_units bigint,
  add column usdt_received_units bigint,
  add column usdt_difference_units bigint generated always as (usdt_quoted_units - usdt_received_units) stored,
  add column usdt_mined_at timestamptz,
  add constraint admin_usdt_receipt_complete check (
    payment_method <> 'usdt' or (
      usdt_quoted_units is not null and usdt_quoted_units > 0
      and usdt_received_units is not null and usdt_received_units > 0
      and usdt_mined_at is not null and payment_ref ~ '^[0-9a-f]{64}$'
    )
  );

-- The Worker authenticates the operator and reads the original quote, including
-- the destination in effect before any subsequent wallet rotation.
create function private.admin_usdt_receipt(_actor uuid, _order text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if _actor is null or (auth.uid() is not null and auth.uid() <> _actor)
    or public.has_role(_actor,'admin') is not true then
    raise exception '需要管理员权限' using errcode='42501';
  end if;
  return (
    select jsonb_build_object(
      'network',q.network,'recipient',q.recipient,'amount_units',q.amount_units,
      'amount_cny',q.amount_cny,'created_at',q.created_at,'expires_at',q.expires_at,
      'txid',e.payment_ref,'received_units',e.usdt_received_units,
      'difference_units',e.usdt_difference_units,'mined_at',e.usdt_mined_at,'checked_at',e.checked_at
    )
    from private.usdt_quotes q join public.orders o on o.id=q.order_id
    left join private.admin_payment_evidence e on e.order_id=o.id and e.payment_method='usdt'
    where o.id=_order and o.payment_method='usdt' and o.is_recharge is false and q.amount_cny=o.amount
      and ((o.status='completed' and e.payment_ref=q.txid and e.payment_ref=o.payment_ref)
        or (q.txid is null and q.verified_at is null and o.paid_at is null and o.payment_ref is null
          and o.card_secret is null and o.delivery_text is null and (
            (o.status in ('pending_payment','pay_processing') and o.payment_status='pending')
            or (o.status='closed' and o.close_reason='timeout_auto' and o.payment_status='cancelled')
          )))
  );
end;
$$;

create function private.admin_usdt_text_delivery(
  _actor uuid, _order text, _body text, _txid text, _network text, _recipient text,
  _quoted_units bigint, _amount_cny numeric, _received_units bigint, _mined timestamptz
) returns text language plpgsql security definer set search_path='' as $$
declare
  o public.orders%rowtype;
  q private.usdt_quotes%rowtype;
  content text := btrim(_body);
begin
  if _actor is null or (auth.uid() is not null and auth.uid() <> _actor)
    or public.has_role(_actor,'admin') is not true then
    raise exception '需要管理员权限' using errcode='42501';
  end if;
  if coalesce(length(content),0) not between 1 and 6000 or content !~ '[^[:space:]]'
    or _txid is null or _txid !~ '^[0-9a-f]{64}$'
    or _received_units is null or _received_units<=0 or _mined is null then return 'invalid'; end if;

  -- Take locks in the same order as usdt_confirm_transfer. The quote's unique
  -- (network, txid) key is shared by manual acceptance and the automatic sweep.
  select * into o from public.orders where id=_order for update;
  if not found or o.payment_method is distinct from 'usdt' or o.is_recharge is not false
    or o.amount is distinct from _amount_cny then return 'ineligible'; end if;
  select * into q from private.usdt_quotes where order_id=_order for update;
  if not found or q.amount_cny is distinct from o.amount or q.network is distinct from _network
    or q.recipient is distinct from _recipient or q.amount_units is distinct from _quoted_units
    or _mined<date_trunc('second',q.created_at) or _mined>q.expires_at then return 'invalid'; end if;

  if o.status='completed' and o.payment_ref=_txid and q.txid=_txid and o.delivery_text=content
    and exists(select 1 from private.admin_payment_evidence where order_id=o.id and payment_method='usdt'
      and payment_ref=_txid and usdt_received_units=_received_units and usdt_mined_at=_mined)
  then return 'delivered'; end if;
  if not coalesce((o.status in ('pending_payment','pay_processing') and o.payment_status='pending')
      or (o.status='closed' and o.close_reason='timeout_auto' and o.payment_status='cancelled'),false)
    or o.card_secret is not null or o.delivery_text is not null or o.paid_at is not null
    or o.payment_ref is not null or q.verified_at is not null or q.txid is not null
    or exists(select 1 from public.zpay_transactions where order_id=o.id)
  then return 'ineligible'; end if;

  -- Do not let an override claim a transfer matching another simultaneous quote.
  if exists(select 1 from private.usdt_quotes other where other.network=q.network
    and other.amount_units=_received_units and other.order_id<>o.id and other.recipient=q.recipient
    and _mined between date_trunc('second',other.created_at) and other.expires_at)
  then return 'conflict'; end if;
  update private.usdt_quotes set txid=_txid,verified_at=now() where order_id=o.id;
  insert into private.admin_payment_evidence(
    order_id,payment_method,payment_ref,amount,actor,usdt_quoted_units,usdt_received_units,usdt_mined_at
  ) values(o.id,'usdt',_txid,o.amount,_actor,q.amount_units,_received_units,_mined);

  -- The dashboard groups orders by paid_at in Asia/Shanghai. Book once at
  -- acceptance, retaining the independent on-chain timestamp in the evidence.
  update public.orders set status='completed',payment_status='confirmed',payment_ref=_txid,
    paid_at=now(),confirmed_at=now(),payment_audit_source='admin_verified',payment_audit_at=now(),
    close_reason=null,closed_from_status=null,delivery_text=content,updated_at=now(),
    timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_array(
      jsonb_build_object('at',now(),'label','管理员核实 USDT 到账并文本发货'))
    where id=o.id;
  return 'delivered';
exception when unique_violation then return 'claimed';
end;
$$;

-- Pre-bound invoker wrappers avoid granting general access to the private schema.
create function public.worker_admin_usdt_receipt(_actor uuid, _order text)
returns jsonb language sql stable security invoker set search_path=''
return private.admin_usdt_receipt(_actor,_order);

create function public.worker_admin_usdt_text_delivery(
  _actor uuid, _order text, _body text, _txid text, _network text, _recipient text,
  _quoted_units bigint, _amount_cny numeric, _received_units bigint, _mined timestamptz
) returns text language sql security invoker set search_path=''
return private.admin_usdt_text_delivery(_actor,_order,_body,_txid,_network,_recipient,
  _quoted_units,_amount_cny,_received_units,_mined);

revoke all on function private.admin_usdt_receipt, private.admin_usdt_text_delivery,
  public.worker_admin_usdt_receipt, public.worker_admin_usdt_text_delivery from public,anon,authenticated;
grant execute on function private.admin_usdt_receipt, private.admin_usdt_text_delivery,
  public.worker_admin_usdt_receipt, public.worker_admin_usdt_text_delivery to service_role;
