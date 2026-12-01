-- Simplified sale entry. Historical obligations and allocations are not changed.
SET search_path=app,pg_catalog;
ALTER TABLE sales ADD COLUMN original_property_price numeric(14,2);
UPDATE sales s SET original_property_price=COALESCE(
 (SELECT (v.price->>'list_price')::numeric FROM sale_versions v WHERE v.sale_id=s.id ORDER BY version LIMIT 1),s.list_price);
ALTER TABLE sales ALTER COLUMN original_property_price SET NOT NULL;
CREATE FUNCTION fn_protect_original_price() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' THEN NEW.original_property_price:=NEW.list_price;
 ELSIF NEW.original_property_price IS DISTINCT FROM OLD.original_property_price THEN
 RAISE EXCEPTION 'The original property price cannot be changed'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER protect_original_property_price BEFORE INSERT OR UPDATE ON sales FOR EACH ROW EXECUTE FUNCTION fn_protect_original_price();

-- Internal format is retained for historical snapshots and financial routines.
-- Public APIs accept only booking, months, and cadence.
CREATE FUNCTION fn_simple_plan(p_remaining numeric,p_booking numeric,p_months integer,p_cadence text,p_anchor date DEFAULT current_date)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE v_interval integer;v_special integer;v_normal numeric;v_amount numeric;v_sum numeric:=0;v_groups jsonb:='[]';n integer;
BEGIN
 IF p_remaining<0 OR p_booking<0 THEN RAISE EXCEPTION 'Booking cannot exceed the net price'; END IF;
 IF p_months IS NULL OR p_months<1 OR p_months>240 THEN RAISE EXCEPTION 'Period must be between 1 and 240 months'; END IF;
 IF p_cadence NOT IN ('none','quarterly','semiannual') OR p_cadence IS NULL THEN RAISE EXCEPTION 'Choose None, Quarterly or Semiannual'; END IF;
 IF p_remaining=0 THEN RETURN jsonb_build_object('booking_amount',p_booking::text,'groups','[]'::jsonb,'custom','[]'::jsonb,'period_months',p_months,'larger_installments',p_cadence); END IF;
 v_interval:=CASE p_cadence WHEN 'quarterly' THEN 3 WHEN 'semiannual' THEN 6 ELSE 0 END;
 v_special:=CASE WHEN v_interval=0 THEN 0 ELSE p_months/v_interval END;
 v_normal:=p_remaining/(p_months+v_special);
 FOR n IN 1..p_months LOOP
  v_amount:=round(v_normal*CASE WHEN v_interval>0 AND n%v_interval=0 THEN 2 ELSE 1 END,2);
  IF n=p_months THEN v_amount:=p_remaining-v_sum; END IF;
  IF v_amount<=0 THEN RAISE EXCEPTION 'The remaining balance is too small for this payment period'; END IF;
  v_groups:=v_groups||jsonb_build_array(jsonb_build_object('kind',CASE WHEN v_interval>0 AND n%v_interval=0 THEN p_cadence ELSE 'monthly' END,
   'amount',v_amount::text,'count',1,'first_due',(p_anchor+make_interval(months=>n))::date::text));
  v_sum:=v_sum+v_amount;
 END LOOP;
 RETURN jsonb_build_object('booking_amount',p_booking::text,'groups',v_groups,'custom','[]'::jsonb,'period_months',p_months,'larger_installments',p_cadence);
END $$;

CREATE FUNCTION fn_simple_revision_plan(p_sale integer,p_discount numeric,p_plan jsonb,p_include_overdue boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s sales%ROWTYPE;pr record;v_paid numeric;v_locked numeric;v_remaining numeric;v_total numeric;v_sum numeric:=0;v_amount numeric;v_count integer;v_n integer:=0;r record;v_rows jsonb:='[]';
BEGIN
 SELECT * INTO s FROM sales WHERE id=p_sale;
 IF NOT FOUND OR s.status='cancelled' THEN RAISE EXCEPTION 'Choose a non-cancelled sale'; END IF;
 SELECT * INTO pr FROM fn_sale_price(s.customer_id,s.shop_id,s.original_property_price,p_discount);
 SELECT COALESCE(sum(paid_amount),0),COALESCE(sum(CASE WHEN due_date<=current_date AND NOT p_include_overdue THEN amount-paid_amount ELSE 0 END),0)
 INTO v_paid,v_locked FROM installments WHERE sale_id=p_sale;
 IF pr.net_price<v_paid THEN RAISE EXCEPTION 'Net price cannot be less than confirmed principal already received'; END IF;
 v_remaining:=pr.net_price-v_paid-v_locked;
 IF v_remaining<0 THEN RAISE EXCEPTION 'Price cannot cover paid principal and protected overdue obligations'; END IF;
 IF p_plan->>'mode'='replace' THEN
  RETURN fn_simple_plan(v_remaining,0,(p_plan->>'period_months')::int,p_plan->>'larger_installments');
 END IF;
 IF p_plan->>'mode' IS DISTINCT FROM 'keep' THEN RAISE EXCEPTION 'Choose whether to keep dates or replace the remaining plan'; END IF;
 IF p_include_overdue THEN RAISE EXCEPTION 'Choose a replacement period to move overdue payments'; END IF;
 SELECT COALESCE(sum(amount-paid_amount),0),count(*) INTO v_total,v_count FROM installments
 WHERE sale_id=p_sale AND due_date>current_date AND amount>paid_amount AND NOT retired;
 IF v_remaining>0 AND v_total=0 THEN RAISE EXCEPTION 'No future payment dates remain. Choose a replacement period'; END IF;
 IF v_remaining>0 THEN
 FOR r IN SELECT * FROM installments WHERE sale_id=p_sale AND due_date>current_date AND amount>paid_amount AND NOT retired ORDER BY due_date,seq,id LOOP
  v_n:=v_n+1;v_amount:=round(v_remaining*(r.amount-r.paid_amount)/v_total,2);
  IF v_n=v_count THEN v_amount:=v_remaining-v_sum; END IF;
  IF v_amount<0 THEN RAISE EXCEPTION 'The remaining balance is too small for these dates; choose a replacement period'; END IF;
  IF v_amount>0 THEN v_rows:=v_rows||jsonb_build_array(jsonb_build_object(
   'kind',CASE WHEN r.kind IN ('monthly','quarterly','semiannual','possession','custom') THEN r.kind ELSE 'monthly' END,
   'first_due',r.due_date::text,'count',1,'amount',v_amount::text)); END IF;
  v_sum:=v_sum+v_amount;
 END LOOP;
 END IF;
 RETURN jsonb_build_object('booking_amount','0','groups',v_rows,'custom','[]'::jsonb,'mode','keep');
END $$;

ALTER FUNCTION fn_protect_original_price() SET search_path=app,pg_catalog;
ALTER FUNCTION fn_simple_plan(numeric,numeric,integer,text,date) SET search_path=app,pg_catalog;
ALTER FUNCTION fn_simple_revision_plan(integer,numeric,jsonb,boolean) SET search_path=app,pg_catalog;
REVOKE EXECUTE ON FUNCTION fn_protect_original_price(),fn_simple_plan(numeric,numeric,integer,text,date),fn_simple_revision_plan(integer,numeric,jsonb,boolean) FROM PUBLIC;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='aero_runtime') THEN
 GRANT EXECUTE ON FUNCTION fn_protect_original_price(),fn_simple_plan(numeric,numeric,integer,text,date),fn_simple_revision_plan(integer,numeric,jsonb,boolean) TO aero_runtime;
END IF; END $$;
