create or replace function private.require_order_payment_evidence()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.status is distinct from 'completed' then return new; end if;
  if tg_op='UPDATE' and old.status='completed' and old.card_secret is not distinct from new.card_secret
    and old.delivery_text is not distinct from new.delivery_text then return new; end if;
  if new.payment_status='confirmed' and new.paid_at is not null and (
    (new.payment_method='balance' and exists (
      select 1 from public.wallet_transactions w where w.order_id=new.id and w.user_id=new.user_id
        and w.kind='spend' and w.amount=-new.amount
    )) or (new.payment_method='usdt' and exists (
      select 1 from private.usdt_quotes q where q.order_id=new.id and q.verified_at is not null
        and q.txid=new.payment_ref and q.amount_cny=new.amount
    )) or (new.payment_audit_source='admin_verified' and exists (
      select 1 from private.admin_payment_evidence e where e.order_id=new.id and e.amount=new.amount
        and e.payment_ref=new.payment_ref and e.payment_method=new.payment_method
    )) or exists (
      select 1 from public.zpay_transactions t where t.order_id=new.id and t.state in ('paid','settled')
        and t.paid_at is not null and t.provider_trade_no=new.payment_ref and t.amount=new.amount
        and new.payment_method=case when t.channel='alipay_backup' then 'alipay_backup' else 'zpay_'||t.channel end
    )
  ) then return new; end if;
  raise exception '缺少已核验的付款流水，已拦截交付' using errcode='23514';
end;
$$;
