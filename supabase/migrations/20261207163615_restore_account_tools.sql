alter table public.profiles add column invite_code text unique;
alter table public.profiles add column invited_by uuid references public.profiles(id) on delete set null;
create index profiles_referrer_idx on public.profiles(invited_by);
revoke update on public.profiles from authenticated;
grant update(username,avatar_url,contact_email,contact_phone,email) on public.profiles to authenticated;

create function public.my_invite_code()
returns table(ok boolean,code text,message text)
language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  value text;
begin
  select p.invite_code into value from public.profiles p where p.id=uid for update;
  if not found then return query select false,null::text,'账户资料暂不可用'; return; end if;
  if value is null then
    for attempt in 1..12 loop
      value := upper(substr(replace(gen_random_uuid()::text,'-',''),1,8));
      begin
        update public.profiles set invite_code=value where id=uid;
        exit;
      exception when unique_violation then value := null;
      end;
    end loop;
  end if;
  return query select value is not null,value,case when value is null then '请重试' end;
end;
$$;
revoke all on function public.my_invite_code() from public,anon,authenticated;
grant execute on function public.my_invite_code() to authenticated;

create function public.create_wallet_recharge(_amount numeric) returns text
language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  email text;
  order_no text;
begin
  select lower(u.email) into email from auth.users u where id=uid and email_confirmed_at is not null;
  if email is null then raise exception '请先登录并验证邮箱' using errcode='42501'; end if;
  if _amount is null or _amount not between 1 and 9999 or _amount<>round(_amount,2) then
    raise exception '充值金额需为 1 至 9999 元，最多两位小数';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text,582));
  if exists(select 1 from public.blocked_customers where is_active and contact_type='email' and contact_value=email) then
    raise exception '暂时无法充值，请联系客服';
  end if;
  if (select count(*) from public.orders where user_id=uid and is_recharge and status='pending_payment' and expires_at>now())>=5 then
    raise exception '未付款充值单过多，请在我的订单中继续支付或取消';
  end if;
  order_no := 'ZH'||to_char(now() at time zone 'Asia/Shanghai','YYYYMMDD')||upper(substr(gen_random_uuid()::text,1,6));
  insert into public.orders(id,user_id,product_snapshot,quantity,contact_email,lookup_password_hash,
    amount,goods_amount,channel_fee,is_recharge,expires_at)
  values(order_no,uid,jsonb_build_object('title','账户余额充值','price',_amount),1,email,
    replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-',''),
    _amount,_amount,0,true,now()+interval '30 minutes');
  return order_no;
end;
$$;
revoke all on function public.create_wallet_recharge(numeric) from public,anon,authenticated;
grant execute on function public.create_wallet_recharge(numeric) to authenticated;

create function private.credit_verified_wallet_recharge(_order_id text,_trade_no text) returns boolean
language plpgsql set search_path='' as $$
declare
  o public.orders%rowtype;
  balance numeric;
begin
  select * into o from public.orders where id=_order_id for update;
  if not found or o.is_recharge is not true or o.user_id is null
    or o.payment_status is distinct from 'confirmed' or o.paid_at is null
    or o.status is distinct from 'paid_pending_delivery'
    or _trade_no is null or o.payment_ref is distinct from _trade_no
    or o.goods_amount is null or o.goods_amount not between 1 and 9999
    or o.goods_amount+coalesce(o.channel_fee,0)<>o.amount then return false; end if;
  if exists(select 1 from public.wallet_transactions where order_id=o.id and kind='recharge') then return false; end if;
  insert into public.user_wallets(user_id,available_balance,total_recharged)
  values(o.user_id,o.goods_amount,o.goods_amount)
  on conflict(user_id) do update set
    available_balance=public.user_wallets.available_balance+excluded.available_balance,
    total_recharged=public.user_wallets.total_recharged+excluded.total_recharged,updated_at=now()
  returning available_balance into balance;
  insert into public.wallet_transactions(user_id,order_id,kind,amount,balance_after,note,ref)
  values(o.user_id,o.id,'recharge',o.goods_amount,balance,'在线充值',_trade_no);
  update public.orders set status='completed',updated_at=now(),
    timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_object('at',now(),'label','钱包充值到账')
    where id=o.id;
  return true;
end;
$$;
revoke all on function private.credit_verified_wallet_recharge(text,text) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION public.zpay_fulfill_verified_checkout(_provider_order_no text)
 RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  t public.zpay_transactions%rowtype;
  o public.orders%rowtype;
  ids uuid[];
  codes text;
  delivery_body text;
begin
  select * into t from public.zpay_transactions where provider_order_no=_provider_order_no for update;
  if not found then return 'unknown'; end if;
  if t.state<>'paid' then return t.state; end if;
  select * into o from public.orders where id=t.order_id for update;
  if o.status='closed' then
    update public.zpay_transactions set state='review' where provider_order_no=t.provider_order_no;
    return 'review';
  end if;
  if o.status is distinct from 'paid_pending_delivery' or o.payment_ref is distinct from t.provider_trade_no or o.amount<>t.amount then return 'review'; end if;
  if o.is_recharge then
    if not private.credit_verified_wallet_recharge(o.id,t.provider_trade_no) then
      update public.zpay_transactions set state='review' where provider_order_no=t.provider_order_no;
      return 'review';
    end if;
    update public.zpay_transactions set state='settled',settled_at=now() where provider_order_no=t.provider_order_no;
    return 'settled';
  end if;
  select text_to_deliver into delivery_body from private.order_delivery_config where order_id=o.id;
  if delivery_body is null then
  select array_agg(c.id), string_agg(c.code,E'\n' order by c.created_at,c.id) into ids,codes
    from (select id,code,created_at from public.card_secrets where product_id=o.product_id
      and status='unused' and order_id is null order by created_at,id limit o.quantity for update skip locked) c;
  if coalesce(cardinality(ids),0)<>o.quantity then return 'stock_pending'; end if;
  update public.card_secrets set status='used',order_id=o.id,used_at=now() where id=any(ids);
  end if;
  update public.orders set status='completed',card_secret=codes,delivery_text=delivery_body,updated_at=now(),
    timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_object('at',now(),'label','ZPAY 自动发货完成') where id=o.id;
  update public.zpay_transactions set state='settled',settled_at=now() where provider_order_no=t.provider_order_no;
  return 'settled';
end;
$function$;


revoke all on function public.zpay_fulfill_verified_checkout(text) from public,anon,authenticated;
grant execute on function public.zpay_fulfill_verified_checkout(text) to service_role;

create function public.referral_bind(_invite_code text)
returns table(ok boolean,reward_amount numeric,message text)
language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  inviter uuid;
begin
  if uid is null then return query select false,0::numeric,'请先登录'; return; end if;
  select p.id into inviter from public.profiles p where p.invite_code=upper(btrim(_invite_code)) and p.id<>uid;
  if inviter is null then return query select false,0::numeric,'邀请码不存在或不可用'; return; end if;
  update public.profiles p set invited_by=inviter
    where p.id=uid and p.invited_by is null and p.created_at>=now()-interval '24 hours';
  if not found then return query select false,0::numeric,'仅未绑定邀请人的新账号可以填写邀请码'; return; end if;
  return query select true,0::numeric,'邀请关系已生效';
end;
$$;
revoke all on function public.referral_bind(text) from public,anon,authenticated;
grant execute on function public.referral_bind(text) to authenticated;

create function public.my_referral_stats()
returns table(ok boolean,invite_count bigint,available_count bigint,available_amount numeric,used_count bigint)
language sql stable security definer set search_path='' as $$
  select auth.uid() is not null,count(*),0::bigint,0::numeric,0::bigint
  from public.profiles where invited_by=auth.uid();
$$;
revoke all on function public.my_referral_stats() from public,anon,authenticated;
grant execute on function public.my_referral_stats() to authenticated;
