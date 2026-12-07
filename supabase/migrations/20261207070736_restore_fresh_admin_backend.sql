-- Per-day visitor IDs are pseudonymous browser-generated IDs; no IP or fingerprint is stored.
CREATE TABLE IF NOT EXISTS public.daily_visitors (
  day DATE NOT NULL,
  visitor_id TEXT NOT NULL,
  PRIMARY KEY (day, visitor_id)
);
CREATE TABLE IF NOT EXISTS public.daily_login_users (
  day DATE NOT NULL,
  user_id UUID NOT NULL,
  PRIMARY KEY (day, user_id)
);
ALTER TABLE public.daily_visitors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_login_users ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_visitors FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.daily_login_users FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.stat_track_visit(_visitor_id TEXT)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  _today DATE := (NOW() AT TIME ZONE 'Asia/Shanghai')::date;
  _uid UUID := auth.uid();
BEGIN
  IF _visitor_id IS NULL
     OR char_length(_visitor_id) < 8
     OR char_length(_visitor_id) > 64
     OR _visitor_id !~ '^[A-Za-z0-9-]+$' THEN
    RETURN;
  END IF;

  INSERT INTO public.daily_visitors(day, visitor_id)
  VALUES (_today, _visitor_id)
  ON CONFLICT (day, visitor_id) DO NOTHING;

  IF _uid IS NOT NULL THEN
    INSERT INTO public.daily_login_users(day, user_id)
    VALUES (_today, _uid)
    ON CONFLICT (day, user_id) DO NOTHING;
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.stat_track_visit(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.stat_track_visit(TEXT) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_dashboard(_days INTEGER DEFAULT 30)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $$
DECLARE
  result JSONB;
  from_day DATE;
  today_day DATE := (NOW() AT TIME ZONE 'Asia/Shanghai')::date;
  until_day DATE;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'admin access required' USING ERRCODE = '42501';
  END IF;

  from_day := today_day - (GREATEST(1, LEAST(COALESCE(_days, 30), 90)) - 1);
  until_day := today_day + 1;

  SELECT jsonb_build_object(
    'series', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'day', d.day::date::text,
        'revenue', COALESCE(rev.revenue, 0),
        'visits', COALESCE(vis.visits, 0),
        'order_count', COALESCE(rev.order_count, 0)
      ) ORDER BY d.day)
      FROM generate_series(from_day, today_day, interval '1 day') AS d(day)
      LEFT JOIN (
        SELECT (COALESCE(paid_at, payment_audit_at, confirmed_at, updated_at, created_at)
                  AT TIME ZONE 'Asia/Shanghai')::date AS day,
               SUM(amount)::numeric AS revenue,
               COUNT(*)::integer AS order_count
        FROM public.orders
        WHERE status IN ('paid_pending_delivery', 'completed')
          AND COALESCE(paid_at, payment_audit_at, confirmed_at, updated_at, created_at) >=
              (from_day::timestamp AT TIME ZONE 'Asia/Shanghai')
          AND COALESCE(paid_at, payment_audit_at, confirmed_at, updated_at, created_at) <
              (until_day::timestamp AT TIME ZONE 'Asia/Shanghai')
        GROUP BY 1
      ) rev ON rev.day = d.day::date
      LEFT JOIN (
        SELECT day, COUNT(DISTINCT visitor_id)::integer AS visits
        FROM public.daily_visitors
        WHERE day >= from_day AND day < until_day
        GROUP BY day
      ) vis ON vis.day = d.day::date
    ), '[]'::jsonb),
    'today', jsonb_build_object(
      'visits', (SELECT COUNT(DISTINCT visitor_id) FROM public.daily_visitors WHERE day = today_day),
      'login_users', (SELECT COUNT(DISTINCT user_id) FROM public.daily_login_users WHERE day = today_day),
      'order_count', (SELECT COUNT(*) FROM public.orders
        WHERE created_at >= (today_day::timestamp AT TIME ZONE 'Asia/Shanghai')
          AND created_at < (until_day::timestamp AT TIME ZONE 'Asia/Shanghai')),
      'revenue', (SELECT COALESCE(SUM(amount), 0) FROM public.orders
        WHERE status IN ('paid_pending_delivery', 'completed')
          AND COALESCE(paid_at, payment_audit_at, confirmed_at, updated_at, created_at) >=
              (today_day::timestamp AT TIME ZONE 'Asia/Shanghai')
          AND COALESCE(paid_at, payment_audit_at, confirmed_at, updated_at, created_at) <
              (until_day::timestamp AT TIME ZONE 'Asia/Shanghai'))
    ),
    'week_visits', (SELECT COUNT(DISTINCT visitor_id) FROM public.daily_visitors
      WHERE day >= today_day - 6 AND day <= today_day),
    'total_revenue', (SELECT COALESCE(SUM(amount), 0) FROM public.orders
      WHERE status IN ('paid_pending_delivery', 'completed')),
    'total_orders', (SELECT COUNT(*) FROM public.orders),
    'pending_audit', (SELECT COUNT(*) FROM public.orders
      WHERE status IN ('pay_processing', 'pending_audit')
        AND COALESCE(payment_status, 'pending') <> 'confirmed'
        AND paid_at IS NULL)
  ) INTO result;

  RETURN result;
END;
$$;
REVOKE ALL ON FUNCTION public.admin_dashboard(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_dashboard(INTEGER) TO authenticated;
CREATE TABLE IF NOT EXISTS public.order_refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id TEXT NOT NULL REFERENCES public.orders(id) ON DELETE RESTRICT,
  amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  refund_method TEXT NOT NULL DEFAULT 'balance',
  reason TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS order_refunds_order_id_created_at_idx
  ON public.order_refunds(order_id, created_at DESC);
ALTER TABLE public.order_refunds ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS order_refunds_admin_all ON public.order_refunds;
CREATE POLICY order_refunds_admin_all ON public.order_refunds
  FOR ALL
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
GRANT SELECT, INSERT, UPDATE, DELETE ON public.order_refunds TO authenticated;
REVOKE ALL ON public.order_refunds FROM anon;
-- 客户黑名单：手动拉黑恶意卡单客户
CREATE TABLE IF NOT EXISTS public.blocked_customers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_type TEXT NOT NULL CHECK (contact_type IN ('email', 'phone')),
  contact_value TEXT NOT NULL,
  raw_value TEXT,
  reason TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.blocked_customers IS '客户黑名单：按联系方式（邮箱/手机号）拦截下单';
COMMENT ON COLUMN public.blocked_customers.contact_value IS '归一化后的联系方式（邮箱转小写去空格，手机号去空格）';
COMMENT ON COLUMN public.blocked_customers.raw_value IS '管理员录入时的原始值，仅用于展示';
COMMENT ON COLUMN public.blocked_customers.is_active IS 'false 表示已解除拉黑（软删除，保留历史）';

-- 同一联系方式只允许一条生效记录（部分唯一索引，允许多条已解除历史）
CREATE UNIQUE INDEX IF NOT EXISTS blocked_customers_active_key
  ON public.blocked_customers (contact_type, contact_value)
  WHERE is_active;

-- 下单拦截高频查询索引
CREATE INDEX IF NOT EXISTS blocked_customers_lookup_idx
  ON public.blocked_customers (contact_value, is_active);

ALTER TABLE public.blocked_customers ENABLE ROW LEVEL SECURITY;

-- 仅管理员可读写；游客与普通用户完全不可见（下单拦截走 order_create RPC 内部直查，不依赖 SELECT 策略）
DROP POLICY IF EXISTS admins_select_blocked_customers ON public.blocked_customers;
CREATE POLICY admins_select_blocked_customers ON public.blocked_customers
  FOR SELECT USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS admins_insert_blocked_customers ON public.blocked_customers;
CREATE POLICY admins_insert_blocked_customers ON public.blocked_customers
  FOR INSERT WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS admins_update_blocked_customers ON public.blocked_customers;
CREATE POLICY admins_update_blocked_customers ON public.blocked_customers
  FOR UPDATE USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));
-- ============================================
-- 此文件由 Meoo Cloud 自动生成，请勿修改
-- This file is auto-generated by Meoo Cloud, DO NOT MODIFY
-- ============================================

-- 黑名单管理函数（SECURITY DEFINER，内部校验 admin）
-- 返回值范式沿用本项目：标量 TEXT，NULL = 成功，非 NULL = 错误文案

CREATE OR REPLACE FUNCTION public.normalize_contact(_type TEXT, _value TEXT)
RETURNS TEXT
LANGUAGE SQL IMMUTABLE
AS $$
  SELECT CASE
    WHEN _type = 'email' THEN lower(btrim(coalesce(_value, '')))
    WHEN _type = 'phone' THEN btrim(regexp_replace(coalesce(_value, ''), '[^0-9+]', '', 'g'))
    ELSE ''
  END;
$$;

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
  IF _contact_type NOT IN ('email', 'phone') THEN
    RETURN '联系方式类型不合法';
  END IF;
  v_norm := public.normalize_contact(_contact_type, _contact_value);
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

CREATE OR REPLACE FUNCTION public.customer_unblock(_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_ok BOOLEAN;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RETURN '无权限执行此操作';
  END IF;
  UPDATE blocked_customers
     SET is_active = false, updated_at = now()
   WHERE id = _id AND is_active;
  GET DIAGNOSTICS v_ok = ROW_COUNT;
  IF v_ok IS FALSE OR v_ok IS NULL THEN
    RETURN '该记录已解除或不存在，请刷新后重试';
  END IF;
  RETURN NULL;
END;
$$;

-- 可疑买家统计：按联系方式聚合下单总数 / 已完成 / 未支付
CREATE OR REPLACE FUNCTION public.admin_suspect_buyers(_threshold INT DEFAULT 5)
RETURNS TABLE (
  contact_type TEXT,
  contact_value TEXT,
  display_value TEXT,
  total_orders BIGINT,
  paid_orders BIGINT,
  unpaid_orders BIGINT,
  last_order_at TIMESTAMPTZ
)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RETURN;
  END IF;
  RETURN QUERY
  WITH grouped AS (
    SELECT
      CASE WHEN o.contact_email IS NOT NULL AND btrim(o.contact_email) <> ''
           THEN 'email' ELSE 'phone' END AS ctype,
      CASE WHEN o.contact_email IS NOT NULL AND btrim(o.contact_email) <> ''
           THEN lower(btrim(o.contact_email))
           ELSE btrim(regexp_replace(coalesce(o.contact_phone, ''), '[^0-9+]', '', 'g'))
      END AS cvalue,
      count(*) AS total,
      count(*) FILTER (WHERE o.status IN ('paid_pending_delivery', 'completed')
                        OR o.card_secret IS NOT NULL) AS paid,
      count(*) FILTER (WHERE o.status IN ('pending_payment', 'pay_processing', 'closed')
                        AND o.card_secret IS NULL) AS unpaid,
      max(o.created_at) AS last_at
    FROM orders o
    WHERE (o.contact_email IS NOT NULL AND btrim(o.contact_email) <> '')
       OR (o.contact_phone IS NOT NULL AND btrim(o.contact_phone) <> '')
    GROUP BY 1, 2
  )
  SELECT
    g.ctype,
    g.cvalue,
    g.cvalue AS display_value,
    g.total,
    g.paid,
    g.unpaid,
    g.last_at
  FROM grouped g
  WHERE g.unpaid >= greatest(coalesce(_threshold, 5), 1)
     OR g.total >= greatest(coalesce(_threshold, 5), 1)
  ORDER BY g.unpaid DESC, g.total DESC, g.last_at DESC
  LIMIT 100;
END;
$$;

REVOKE ALL ON FUNCTION public.normalize_contact(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.customer_block(TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.customer_unblock(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_suspect_buyers(INT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.customer_block(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.customer_unblock(UUID) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_suspect_buyers(INT) TO authenticated;

-- ============================================
-- 此文件由 Meoo Cloud 自动生成，请勿修改
-- This file is auto-generated by Meoo Cloud, DO NOT MODIFY
-- ============================================

-- ============================================
-- 频控配套两张表：白名单（跳过次数限制）+ 拦截日志（判断误伤）
-- ============================================

-- ① 频控白名单：店主测试账号 / 老顾客，命中即跳过下单次数限制
CREATE TABLE IF NOT EXISTS public.rate_limit_whitelist (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_type TEXT NOT NULL CHECK (contact_type IN ('email', 'phone')),
  contact_value TEXT NOT NULL,
  raw_value TEXT,
  note TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.rate_limit_whitelist IS '下单频控白名单：按联系方式（邮箱/手机号）跳过次数限制，不影响黑名单与人机校验';
COMMENT ON COLUMN public.rate_limit_whitelist.contact_value IS '归一化后的联系方式（邮箱转小写去空格，手机号只留数字和加号）';
COMMENT ON COLUMN public.rate_limit_whitelist.is_active IS 'false 表示已移除（软删除，保留历史）';

CREATE UNIQUE INDEX IF NOT EXISTS rate_limit_whitelist_active_key
  ON public.rate_limit_whitelist (contact_type, contact_value)
  WHERE is_active;

CREATE INDEX IF NOT EXISTS rate_limit_whitelist_lookup_idx
  ON public.rate_limit_whitelist (contact_value, is_active);

ALTER TABLE public.rate_limit_whitelist ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS admins_select_rate_limit_whitelist ON public.rate_limit_whitelist;
CREATE POLICY admins_select_rate_limit_whitelist ON public.rate_limit_whitelist
  FOR SELECT USING (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS admins_insert_rate_limit_whitelist ON public.rate_limit_whitelist;
CREATE POLICY admins_insert_rate_limit_whitelist ON public.rate_limit_whitelist
  FOR INSERT WITH CHECK (public.has_role(auth.uid(), 'admin'));

DROP POLICY IF EXISTS admins_update_rate_limit_whitelist ON public.rate_limit_whitelist;
CREATE POLICY admins_update_rate_limit_whitelist ON public.rate_limit_whitelist
  FOR UPDATE USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

-- ② 频控拦截日志：被拦请求不会 INSERT orders，必须单独记审计行
CREATE TABLE IF NOT EXISTS public.rate_limit_blocks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  contact_type TEXT NOT NULL,
  contact_value TEXT NOT NULL,
  user_id UUID,
  window_seconds INT NOT NULL,
  max_orders INT NOT NULL,
  recent_count INT NOT NULL,
  blocked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.rate_limit_blocks IS '下单频控拦截日志：记录被拦联系方式、当时规则与实际单数，供管理员判断误伤';
COMMENT ON COLUMN public.rate_limit_blocks.recent_count IS '拦截那一刻窗口内该联系方式的既有订单数';

CREATE INDEX IF NOT EXISTS rate_limit_blocks_time_idx
  ON public.rate_limit_blocks (blocked_at DESC);

CREATE INDEX IF NOT EXISTS rate_limit_blocks_contact_idx
  ON public.rate_limit_blocks (contact_value, blocked_at DESC);

ALTER TABLE public.rate_limit_blocks ENABLE ROW LEVEL SECURITY;

-- 仅管理员可读；写入全部由 order_create（SECURITY DEFINER）内部完成，不开放任何 INSERT 策略
DROP POLICY IF EXISTS admins_select_rate_limit_blocks ON public.rate_limit_blocks;
CREATE POLICY admins_select_rate_limit_blocks ON public.rate_limit_blocks
  FOR SELECT USING (public.has_role(auth.uid(), 'admin'));

-- ============================================
-- 此文件由 Meoo Cloud 自动生成，请勿修改
-- This file is auto-generated by Meoo Cloud, DO NOT MODIFY
-- ============================================

-- ============================================
-- 频控白名单管理函数（SECURITY DEFINER，内部校验 admin）
-- 返回值范式沿用本项目：标量 TEXT，NULL = 成功，非 NULL = 错误文案
-- 归一化复用 public.normalize_contact(TEXT, TEXT)（黑名单迁移已建）
-- ============================================

CREATE OR REPLACE FUNCTION public.rate_limit_whitelist_add(
  _contact_type TEXT,
  _contact_value TEXT,
  _note TEXT DEFAULT '店主测试账号'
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
  IF _contact_type NOT IN ('email', 'phone') THEN
    RETURN '联系方式类型不合法';
  END IF;
  v_norm := public.normalize_contact(_contact_type, _contact_value);
  IF v_norm = '' THEN
    RETURN '请填写要加入白名单的邮箱或手机号';
  END IF;

  -- 已有生效记录 → 视为重复
  SELECT id INTO v_id FROM rate_limit_whitelist
   WHERE contact_type = _contact_type AND contact_value = v_norm AND is_active
   LIMIT 1;
  IF v_id IS NOT NULL THEN
    RETURN '该联系方式已在白名单中';
  END IF;

  -- 有已移除的历史记录 → 重新置为生效
  UPDATE rate_limit_whitelist
     SET is_active = true,
         note = coalesce(nullif(btrim(_note), ''), '店主测试账号'),
         raw_value = btrim(_contact_value), created_by = auth.uid(), updated_at = now()
   WHERE contact_type = _contact_type AND contact_value = v_norm
     AND id = (SELECT id FROM rate_limit_whitelist
                WHERE contact_type = _contact_type AND contact_value = v_norm AND NOT is_active
                ORDER BY updated_at DESC LIMIT 1);
  IF FOUND THEN
    RETURN NULL;
  END IF;

  INSERT INTO rate_limit_whitelist (contact_type, contact_value, raw_value, note, created_by)
  VALUES (_contact_type, v_norm, btrim(_contact_value),
          coalesce(nullif(btrim(_note), ''), '店主测试账号'), auth.uid());
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.rate_limit_whitelist_remove(_id UUID)
RETURNS TEXT
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_rows INT;
BEGIN
  IF NOT public.has_role(auth.uid(), 'admin') THEN
    RETURN '无权限执行此操作';
  END IF;
  UPDATE rate_limit_whitelist
     SET is_active = false, updated_at = now()
   WHERE id = _id AND is_active;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RETURN '该记录已移除或不存在，请刷新后重试';
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.rate_limit_whitelist_add(TEXT, TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.rate_limit_whitelist_remove(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rate_limit_whitelist_add(TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rate_limit_whitelist_remove(UUID) TO authenticated;

-- ============================================
-- 此文件由 Meoo Cloud 自动生成，请勿修改
-- This file is auto-generated by Meoo Cloud, DO NOT MODIFY
-- ============================================

-- 创建商品图片存储桶（公开可读，仅管理员可写）
INSERT INTO storage.buckets (id, name, public)
VALUES ('product-images', 'product-images', true)
ON CONFLICT (id) DO NOTHING;

-- 允许 anon/authenticated 读取该 bucket 元数据（storage.objects 策略需按 name 查 id）
CREATE POLICY clients_select_product_images_bucket ON storage.buckets
FOR SELECT TO anon, authenticated
USING (name = 'product-images');

-- 仅管理员可上传
CREATE POLICY admins_insert_product_images ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
  bucket_id = (SELECT id FROM storage.buckets WHERE name = 'product-images')
  AND public.has_role(auth.uid(), 'admin')
);

-- 所有人可读（商品图本就公开）
CREATE POLICY public_select_product_images ON storage.objects
FOR SELECT TO anon, authenticated
USING (
  bucket_id = (SELECT id FROM storage.buckets WHERE name = 'product-images')
);


alter table public.rate_limit_whitelist add column if not exists source text not null default 'manual';
alter table public.products add column if not exists parent_code text;
alter table public.products alter column stock_level set default 'out';

revoke insert, update, delete on public.order_refunds from anon, public;
revoke update, delete on public.order_refunds from authenticated;
create or replace function public.check_admin_refund_entry() returns trigger
language plpgsql set search_path = '' as $$
declare
  o public.orders%rowtype;
  recorded numeric;
begin
  select * into o from public.orders where id=new.order_id for update;
  if not found or o.paid_at is null or o.payment_status is distinct from 'confirmed' then
    raise exception '订单尚未核账，无法登记退款';
  end if;
  select coalesce(sum(amount),0) into recorded from public.order_refunds where order_id=o.id;
  if new.amount is null or new.amount <= 0 or recorded + new.amount > o.amount then
    raise exception '退款登记金额超出实付余额';
  end if;
  new.created_by := auth.uid();
  return new;
end;
$$;
revoke execute on function public.check_admin_refund_entry() from public, anon, authenticated;
drop trigger if exists validate_admin_refund_entry on public.order_refunds;
create trigger validate_admin_refund_entry before insert on public.order_refunds
for each row execute function public.check_admin_refund_entry();

-- This action only retries fulfillment for a transaction already verified by ZPAY.
create or replace function public.order_confirm_payment(_order_id text)
returns table(ok boolean, message text) language plpgsql security definer set search_path='' as $$
declare
  provider_no text;
  result text;
begin
  if not public.has_role(auth.uid(),'admin') then
    raise exception 'admin access required' using errcode='42501';
  end if;
  select provider_order_no into provider_no from public.zpay_transactions
    where order_id=_order_id and state in ('paid','settled');
  if not found then
    return query select false,'此订单尚未收到 ZPAY 的已付款确认';
    return;
  end if;
  result := public.zpay_fulfill_verified_checkout(provider_no);
  return query select result='settled',
    case result when 'settled' then '订单已完成发货' when 'stock_pending' then '卡密库存不足，补货后会自动重试'
      else '当前订单需核对付款记录' end;
end;
$$;

create or replace function public.order_close(_order_id text) returns text
language plpgsql security definer set search_path='' as $$
declare o public.orders%rowtype;
begin
  if not public.has_role(auth.uid(),'admin') then
    raise exception 'admin access required' using errcode='42501';
  end if;
  select * into o from public.orders where id=_order_id for update;
  if not found then return '订单不存在'; end if;
  if o.status='closed' then return null; end if;
  if o.status is distinct from 'pending_payment' or o.paid_at is not null or
     exists(select 1 from public.zpay_transactions where order_id=o.id) then
    return '该订单已进入支付流程或已收款，请先核对网关记录';
  end if;
  update public.orders set status='closed',payment_status='cancelled',close_reason='manual_admin',
    updated_at=now(),timeline=coalesce(timeline,'[]'::jsonb)||jsonb_build_object('at',now(),'label','管理员关闭订单')
    where id=o.id;
  return null;
end;
$$;
revoke execute on function public.order_confirm_payment(text),public.order_close(text) from public,anon;
grant execute on function public.order_confirm_payment(text),public.order_close(text) to authenticated;

create or replace function public.refresh_catalog_stock(_product_id text) returns void
language plpgsql set search_path='' as $$
begin
  update public.products set stock_level=(
    select case count(*) when 0 then 'out' when 1 then 'few'
      else case when count(*)<=5 then 'some' else 'many' end end
    from public.card_secrets where product_id=_product_id and status='unused' and order_id is null
  ) where id=_product_id;
end;
$$;
create or replace function public.refresh_catalog_stock_on_write() returns trigger
language plpgsql set search_path='' as $$
begin
  if tg_op<>'INSERT' then perform public.refresh_catalog_stock(old.product_id); end if;
  if tg_op='INSERT' or (tg_op='UPDATE' and old.product_id is distinct from new.product_id) then
    perform public.refresh_catalog_stock(new.product_id);
  end if;
  return null;
end;
$$;
revoke execute on function public.refresh_catalog_stock(text),public.refresh_catalog_stock_on_write()
  from public,anon;
grant execute on function public.refresh_catalog_stock(text) to authenticated,service_role;
drop trigger if exists refresh_catalog_stock on public.card_secrets;
create trigger refresh_catalog_stock after insert or update of status,order_id,product_id or delete on public.card_secrets
  for each row execute function public.refresh_catalog_stock_on_write();

grant select,insert,update on public.blocked_customers, public.rate_limit_whitelist to authenticated;
grant select on public.rate_limit_blocks to authenticated;

create or replace function public.order_create(
  _id text, _product_id text, _product_snapshot jsonb, _quantity integer,
  _contact_email text, _contact_phone text, _lookup_password_hash text,
  _note text, _amount numeric, _coupon_code text default null,
  _challenge_id text default null, _challenge_answer text default null,
  _payment_method text default null, _is_recharge boolean default false
) returns table(ok boolean,order_id text,message text,discount numeric,channel_fee numeric)
language plpgsql security definer set search_path = '' as $$
declare
  p public.products%rowtype;
  due numeric;
  email text := nullif(lower(btrim(_contact_email)), '');
  phone text := nullif(public.normalize_contact('phone', _contact_phone), '');
  rule jsonb;
  cap int := 8;
  age_seconds int := 300;
  recent int;
begin
  if _id is null or _id !~ '^ZH[0-9]{8}[A-Z0-9]{6}$'
    or _quantity is null or _quantity not between 1 and 10
    or _lookup_password_hash is null or _lookup_password_hash !~ '^[a-f0-9]{64}$'
    or (email is null and phone is null) or length(email)>254 or length(phone)>30
    or _is_recharge or _coupon_code is not null or _payment_method is not null then
    return query select false,null::text,'请检查下单信息',0::numeric,0::numeric;
    return;
  end if;
  select * into p from public.products where id=_product_id and is_active and delivery_method='auto' and price>0;
  if not found or (select count(*) from public.card_secrets cs where cs.product_id=p.id and cs.status='unused' and cs.order_id is null)<_quantity then
    return query select false,null::text,'商品不可售或库存不足',0::numeric,0::numeric;
    return;
  end if;
  due := p.price*_quantity;
  if _amount is distinct from due then
    return query select false,null::text,'商品金额已更新，请刷新后重试',0::numeric,0::numeric;
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(coalesce(email, phone),0));
  if exists (select 1 from public.blocked_customers b where b.is_active
      and ((b.contact_type='email' and b.contact_value=email) or (b.contact_type='phone' and b.contact_value=phone))) then
    return query select false,null::text,'您暂时无法下单，请联系商家',0::numeric,0::numeric;
    return;
  end if;
  select value into rule from public.site_settings where key='captcha';
  if (rule->>'max_orders') ~ '^[0-9]{1,3}$' then cap := least(100,(rule->>'max_orders')::int); end if;
  if (rule->>'cap_window_seconds') ~ '^[0-9]{1,4}$' then
    age_seconds := greatest(1,least(3600,(rule->>'cap_window_seconds')::int *
      case when rule->>'cap_window_unit'='minutes' then 60 else 1 end));
  end if;
  if not exists (select 1 from public.rate_limit_whitelist w where w.is_active
      and ((w.contact_type='email' and w.contact_value=email) or (w.contact_type='phone' and w.contact_value=phone))) then
    select count(*) into recent from public.orders
      where created_at>now()-make_interval(secs=>age_seconds)
      and ((email is not null and contact_email=email)
        or (phone is not null and public.normalize_contact('phone',contact_phone)=phone));
    if recent>=cap then
      insert into public.rate_limit_blocks(contact_type,contact_value,user_id,window_seconds,max_orders,recent_count)
        values (case when email is null then 'phone' else 'email' end,coalesce(email,phone),auth.uid(),age_seconds,cap,recent);
      return query select false,null::text,'下单频繁，请稍后再试',0::numeric,0::numeric;
      return;
    end if;
  end if;
  insert into public.orders(id,user_id,product_id,product_snapshot,quantity,contact_email,contact_phone,
    lookup_password_hash,note,amount,goods_amount,expires_at)
  values (_id,auth.uid(),p.id,jsonb_build_object('title',p.title,'price',p.price,'subtitle',p.subtitle,'redeem_url',p.redeem_url),
    _quantity,email,nullif(btrim(_contact_phone),''),_lookup_password_hash,left(_note,1000),due,due,now()+interval '30 minutes');
  return query select true,_id,null::text,0::numeric,0::numeric;
exception when unique_violation then
  return query select false,null::text,'订单号重复，请重试',0::numeric,0::numeric;
end;
$$;


grant select, update on public.products to service_role;
