do $$
declare definition text := pg_get_functiondef('public.order_create(text,text,jsonb,integer,text,text,text,text,numeric,text,text,text,text,boolean)'::regprocedure);
begin
  if strpos(definition,'_quantity not between 1 and 10') = 0 then raise exception 'Unexpected order_create quantity guard'; end if;
  execute replace(definition,'_quantity not between 1 and 10','_quantity < 1');
end;
$$;
