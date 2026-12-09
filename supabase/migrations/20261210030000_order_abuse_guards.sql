alter table public.blocked_customers drop constraint blocked_customers_contact_type_check,
  add constraint blocked_customers_contact_type_check check (contact_type in ('email','phone','email_domain'));

CREATE OR REPLACE FUNCTION public.customer_block(
  _contact_type TEXT,
  _contact_value TEXT,
  _reason TEXT DEFAULT '多次下单未支付'
)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_norm TEXT;
  v_id UUID;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RETURN '无权限执行此操作';
  END IF;
  IF _contact_type NOT IN ('email', 'phone', 'email_domain') THEN
    RETURN '联系方式类型不合法';
  END IF;
  IF _contact_type = 'email_domain' THEN
    v_norm := lower(regexp_replace(btrim(_contact_value), '^@', ''));
    IF v_norm IS NULL OR length(v_norm)>253 OR v_norm !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?([.][a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$' THEN
      RETURN '请填写完整邮箱域名，例如 example.com';
    END IF;
  ELSE
    v_norm := public.normalize_contact(_contact_type, _contact_value);
  END IF;
  IF v_norm = '' THEN
    RETURN '请填写要拉黑的邮箱或手机号';
  END IF;

  -- 已有生效记录 → 视为重复
  SELECT id INTO v_id FROM blocked_customers
   WHERE contact_type = _contact_type AND contact_value = v_norm AND is_active
   LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN '该联系方式已在黑名单中';
  END IF;

  -- 有已解除的历史记录 → 重新置为生效
  UPDATE blocked_customers
     SET is_active = true, reason = coalesce(nullif(btrim(_reason), ''), '多次下单未支付'),
         raw_value = btrim(_contact_value), created_by = auth.uid(), updated_at = now()
   WHERE contact_type = _contact_type AND contact_value = v_norm
     AND id = (SELECT id FROM blocked_customers
                WHERE contact_type = _contact_type AND contact_value = v_norm AND NOT is_active
                ORDER BY updated_at DESC LIMIT 1);
  IF FOUND THEN
    RETURN NULL;
  END IF;

  INSERT INTO blocked_customers (contact_type, contact_value, raw_value, reason, created_by)
  VALUES (_contact_type, v_norm, btrim(_contact_value),
          coalesce(nullif(btrim(_reason), ''), '多次下单未支付'), auth.uid());
  RETURN NULL;
END;
$$;

create function private.order_email_domain_blocked(email text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.blocked_customers b
    where b.is_active and b.contact_type='email_domain'
      and (domain=b.contact_value or right(domain,length(b.contact_value)+1)='.'||b.contact_value)
  ) from (select trim(trailing '.' from lower(substring(btrim(email) from '[^@]+$'))) as domain) normalized
$$;

create function private.guard_order_email_domain() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if private.order_email_domain_blocked(new.contact_email) then
    raise exception '暂时无法下单，请联系客服';
  end if;
  return new;
end;
$$;
revoke all on function private.order_email_domain_blocked(text),private.guard_order_email_domain() from public,anon,authenticated;
create trigger guard_order_email_domain before insert on public.orders
for each row execute function private.guard_order_email_domain();

insert into public.blocked_customers(contact_type,contact_value,raw_value,reason)
values ('email_domain','example.com','example.com','示例邮箱域名批量未付款下单')
on conflict do nothing;

create index store_device_orders_by_time on public.store_order_devices(device_hash,created_at desc);

create or replace function public.worker_create_order_with_device(
  _buyer uuid,_id text,_product_id text,_quantity integer,_email text,_phone text,_lookup_hash text,_note text,
  _amount numeric,_coupon text,_ip inet,_country text,_region text,_city text,_device text
) returns table(ok boolean,order_id text,message text,discount numeric,channel_fee numeric,expires_at timestamptz)
language plpgsql security definer set search_path='' as $$
declare r record;
begin
  if private.order_email_domain_blocked(_email) or public.worker_purchase_blocked(_ip,_buyer,_device,_id) then
    return query select false,null::text,'暂时无法下单，请联系客服'::text,null::numeric,null::numeric,null::timestamptz;
    return;
  end if;
  if _buyer is null then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(_device, 974));
    if exists (
      select 1 from public.store_order_devices d join public.orders o on o.id=d.order_id
      where d.device_hash=_device and d.created_at > now()-interval '5 minutes'
        and o.user_id is null and o.status in ('pending_payment','pay_processing') and o.paid_at is null
      limit 1 offset 4
    ) then
      return query select false,null::text,'未付款订单较多，请先处理已有订单或稍后再试'::text,null::numeric,null::numeric,null::timestamptz;
      return;
    end if;
  end if;
  select * into r from public.create_order_for_checkout(_buyer,_id,_product_id,_quantity,_email,_phone,
    _lookup_hash,_note,_amount,_coupon,_ip,_country,_region,_city);
  if r.ok then
    insert into public.store_order_devices(order_id,device_hash) values (r.order_id,_device)
    on conflict on constraint store_order_devices_pkey do nothing;
  end if;
  return query select r.ok,r.order_id,r.message,r.discount,r.channel_fee,r.expires_at;
end;
$$;
