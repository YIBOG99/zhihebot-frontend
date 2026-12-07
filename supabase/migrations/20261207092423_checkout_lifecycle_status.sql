create function public.create_order_for_checkout(
  _buyer uuid,_id text,_product_id text,_quantity integer,_email text,_phone text,_lookup_hash text,_note text,
  _amount numeric,_coupon text,_ip inet,_country text,_region text,_city text
) returns table(ok boolean,order_id text,message text,discount numeric,channel_fee numeric,expires_at timestamptz)
language plpgsql set search_path='' as $$
declare r record; deadline timestamptz;
begin
  select * into r from public.create_order_from_worker(_buyer,_id,_product_id,_quantity,_email,_phone,
    _lookup_hash,_note,_amount,_coupon,_ip,_country,_region,_city);
  if r.ok then select o.expires_at into deadline from public.orders o where o.id=r.order_id; end if;
  return query select r.ok,r.order_id,r.message,r.discount,r.channel_fee,deadline;
end;
$$;
revoke execute on function public.create_order_for_checkout(uuid,text,text,integer,text,text,text,text,numeric,text,inet,text,text,text) from public,anon,authenticated;
grant execute on function public.create_order_for_checkout(uuid,text,text,integer,text,text,text,text,numeric,text,inet,text,text,text) to service_role;

CREATE OR REPLACE FUNCTION public.fresh_order_lookup(_order_id text, _contact text, _password_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  o public.orders%rowtype;
begin
  select * into o from public.orders where id=_order_id for update;
  if not found then return null; end if;
  if o.lookup_locked_until>now() then return null; end if;
  if _contact is null or btrim(_contact)='' or
     (o.contact_email is distinct from lower(btrim(_contact)) and o.contact_phone is distinct from btrim(_contact))
     or _password_hash is null or o.lookup_password_hash is distinct from _password_hash then
    update public.orders set
      lookup_fail_count=case when lookup_fail_count>=4 then 0 else lookup_fail_count+1 end,
      lookup_locked_until=case when lookup_fail_count>=4 then now()+interval '10 minutes' else null end
      where id=o.id;
    return null;
  end if;
  update public.orders set lookup_fail_count=0, lookup_locked_until=null where id=o.id;
  return jsonb_build_object('id',o.id,'product_snapshot',o.product_snapshot,'quantity',o.quantity,
    'amount',o.amount,'status',o.status,'payment_status',o.payment_status,'paid_at',o.paid_at,'confirmed_at',o.confirmed_at,'payment_method',o.payment_method,'closed_from_status',o.closed_from_status,'card_secret',case when o.status='completed' or (o.status='closed' and o.closed_from_status='completed') then o.card_secret end,
    'delivery_text',case when o.status='completed' or (o.status='closed' and o.closed_from_status='completed') then o.delivery_text end,'customer_messages',o.customer_messages,'timeline',o.timeline,'created_at',o.created_at,'expires_at',o.expires_at,'close_reason',o.close_reason);
end;
$function$;
