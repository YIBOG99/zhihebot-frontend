create or replace function public.create_order_from_worker(
  _buyer uuid, _id text, _product_id text, _quantity int, _email text, _phone text,
  _lookup_hash text, _note text, _amount numeric, _coupon text,
  _ip inet, _country text, _region text, _city text
) returns table(ok boolean, order_id text, message text, discount numeric, channel_fee numeric)
language plpgsql security definer set search_path='' as $$
declare r record; existing public.orders%rowtype;
begin
  if _id ~ '^ZH[0-9]{8}[A-Z0-9]{6}$' then
    perform pg_advisory_xact_lock(hashtextextended(_id, 1));
    select * into existing from public.orders where id=_id;
    if found then
      if existing.user_id is not distinct from _buyer
        and existing.lookup_password_hash is not null and existing.lookup_password_hash=_lookup_hash
        and existing.product_id=_product_id and existing.quantity=_quantity and existing.goods_amount=_amount
        and existing.contact_email is not distinct from nullif(lower(btrim(_email)),'')
        and existing.contact_phone is not distinct from nullif(btrim(_phone),'')
        and existing.note is not distinct from left(_note,1000)
        and _coupon is null and existing.status='pending_payment'
        and existing.payment_method is null and existing.expires_at>now() then
        return query select true,_id,null::text,0::numeric,0::numeric;
      else
        return query select false,null::text,'该下单请求已处理或已失效，请先查看订单',0::numeric,0::numeric;
      end if;
      return;
    end if;
  end if;
  perform set_config('request.jwt.claim.sub',coalesce(_buyer::text,''),true);
  perform set_config('request.jwt.claims',case when _buyer is null then '{}' else
    jsonb_build_object('sub',_buyer)::text end,true);
  select * into r from public.order_create(_id,_product_id,'{}'::jsonb,_quantity,
    _email,_phone,_lookup_hash,_note,_amount,_coupon);
  if r.ok then
    insert into public.order_client_meta(order_id,ip,country,region,city)
    values(r.order_id,_ip,left(nullif(_country,''),2),left(nullif(_region,''),128),left(nullif(_city,''),128));
  end if;
  return query select r.ok,r.order_id,r.message,r.discount,r.channel_fee;
end;
$$;
