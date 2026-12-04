-- The percentage discount is worked out on the booking amount for new sales.
SET search_path=app,pg_catalog;
ALTER TABLE sales ADD COLUMN discount_basis text NOT NULL DEFAULT 'price' CHECK(discount_basis IN ('price','booking')),
 ADD COLUMN booking_gross numeric(14,2) CHECK(booking_gross>0);

DROP FUNCTION fn_quote_sale(integer,integer,numeric,numeric,numeric,date,integer);
CREATE FUNCTION fn_quote_sale(p_customer integer,p_shop integer,p_discount numeric DEFAULT NULL,p_additional numeric DEFAULT 0,
 p_rate numeric DEFAULT NULL,p_date date DEFAULT current_date,p_sale integer DEFAULT NULL,p_booking numeric DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE sh shops%ROWTYPE;s sales%ROWTYPE;pr record;base numeric;rate numeric;pct numeric;premium_pct numeric;premium numeric;discount numeric;net numeric; road_pct numeric:=0;road_amount numeric:=0;road_direction text:='premium';road_flag boolean;
 basis text:='booking';booking numeric:=p_booking;percent_amount numeric;
BEGIN
 SELECT * INTO sh FROM shops WHERE id=p_shop;
 IF NOT FOUND THEN RAISE EXCEPTION 'Choose an existing shop'; END IF;
 IF p_sale IS NOT NULL THEN
  SELECT * INTO s FROM sales WHERE id=p_sale;
  IF s.id IS NULL OR s.customer_id<>p_customer OR s.shop_id<>p_shop THEN RAISE EXCEPTION 'Sale pricing identity does not match'; END IF;
  base:=s.original_property_price;rate:=s.pricing_rate;premium_pct:=s.corner_premium_pct;premium:=s.corner_premium_amount;road_pct:=s.road_facing_pct;road_amount:=s.road_facing_amount;road_direction:=s.road_facing_direction;road_flag:=s.road_facing_classification;
  basis:=s.discount_basis;booking:=s.booking_gross;
 ELSE
  IF p_date IS NULL OR p_date>current_date THEN RAISE EXCEPTION 'Booking date cannot be in the future'; END IF;
  IF p_rate IS NOT NULL AND p_date>=current_date THEN RAISE EXCEPTION 'Historical rates are available only for backdated sales'; END IF;
  rate:=COALESCE(p_rate,sh.rate_per_sqft);
  IF rate<=0 OR rate<>round(rate,2) THEN RAISE EXCEPTION 'Enter a positive rate with at most two decimal places'; END IF;
  base:=round(sh.area_sqft*rate,2);premium_pct:=CASE WHEN sh.is_corner THEN (SELECT d.corner_premium_pct FROM document_pricing_settings d WHERE d.id) ELSE 0 END;
  premium:=round(base*premium_pct/100,2);
  road_flag:=sh.is_road_facing;
  SELECT road_facing_direction,road_facing_pct INTO road_direction,road_pct FROM document_pricing_settings WHERE id;
  road_pct:=CASE WHEN road_flag THEN round(road_pct*2)/2 ELSE 0 END;
  road_amount:=round(base*road_pct/100,2);
 END IF;
 -- Tenant eligibility remains ID-based; its configured percentage cannot be overridden.
 IF EXISTS(SELECT 1 FROM customers c JOIN tenant_discount_policy_types t ON t.type_id=c.type_id WHERE c.id=p_customer) THEN
  SELECT * INTO pr FROM fn_sale_price(p_customer,p_shop,base,p_discount);
 ELSE
  IF NOT EXISTS(SELECT 1 FROM customers WHERE id=p_customer) THEN RAISE EXCEPTION 'Customer not found'; END IF;
  SELECT NULL::integer policy_id,NULL::numeric discount_pct INTO pr;
 END IF;
 pct:=COALESCE(pr.discount_pct,round(COALESCE(p_discount,10)*2)/2);
 IF pct<0 OR pct>100 THEN RAISE EXCEPTION 'Discount percentage must be between zero and 100'; END IF;
 IF p_additional IS NULL OR p_additional<0 OR p_additional<>round(p_additional,2) THEN RAISE EXCEPTION 'Additional discount must be a non-negative currency amount'; END IF;
 -- New sales work the percentage out on the booking amount; saved older sales keep the full price.
 IF basis='booking' THEN
  IF booking IS NOT NULL AND (booking<=0 OR booking<>round(booking,2)) THEN RAISE EXCEPTION 'Enter a positive booking amount with at most two decimal places'; END IF;
  percent_amount:=round(COALESCE(booking,0)*pct/100,2);
  discount:=CASE WHEN booking IS NULL THEN 0 ELSE percent_amount+p_additional END;
  IF booking IS NOT NULL AND discount>=booking THEN RAISE EXCEPTION 'The total discount must be less than the booking amount'; END IF;
 ELSE
  percent_amount:=round(base*pct/100,2);
  discount:=percent_amount+p_additional;
 END IF;
 IF (discount+(CASE WHEN road_direction='discount' THEN road_amount ELSE 0 END))>base THEN RAISE EXCEPTION 'Combined discounts cannot exceed the original property price'; END IF;
 net:=base-discount+premium+CASE WHEN road_direction='discount' THEN -road_amount ELSE road_amount END;
 IF net<=0 THEN RAISE EXCEPTION 'Final property price must be positive'; END IF;
 RETURN jsonb_build_object('list_price',base::text,'discount_pct',pct::text,'percentage_discount_amount',percent_amount::text,
 'discount_basis',basis,'booking_gross',booking::text,'booking_payable',CASE WHEN basis='booking' THEN (booking-discount)::text END,
 'additional_discount_amount',p_additional::text,'discount_amount',(discount+CASE WHEN road_direction='discount' THEN road_amount ELSE 0 END)::text,'net_price',net::text,
 'corner_premium_pct',premium_pct::text,'corner_premium_amount',premium::text,'corner_classification',CASE WHEN p_sale IS NULL THEN sh.is_corner ELSE s.corner_classification END,
 'road_facing_classification',road_flag,'road_facing_direction',road_direction,'road_facing_pct',road_pct::text,'road_facing_amount',road_amount::text,'rate_per_sqft',rate::text,'policy_id',pr.policy_id,'policy_source',CASE WHEN pr.policy_id IS NULL THEN 'manual' ELSE 'tenant_floor_policy' END);
END $$;

CREATE OR REPLACE FUNCTION fn_create_staged_sale(p_customer integer,p_shop integer,p_officer integer,p_discount numeric,p_additional numeric,p_rate numeric,
 p_date date,p_backdate text,p_notes text,p_plan jsonb,p_payment jsonb) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE pr jsonb;v_id integer;actor integer:=NULLIF(current_setting('app.actor_id',true),'')::int;work date;
BEGIN
 PERFORM 1 FROM shops WHERE id=p_shop AND status='available' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Shop is not available'; END IF;
 IF p_date<current_date AND length(btrim(COALESCE(p_backdate,'')))<3 THEN RAISE EXCEPTION 'A reason is required for a past booking date'; END IF;
 IF (p_plan->>'booking_amount') IS NULL THEN RAISE EXCEPTION 'Booking must be positive and no greater than the final price'; END IF;
 pr:=fn_quote_sale(p_customer,p_shop,p_discount,p_additional,p_rate,p_date,NULL,(p_plan->>'booking_amount')::numeric);
 -- From here the plan carries what is actually received at booking; the agreed figure is kept beside it.
 p_plan:=p_plan||jsonb_build_object('booking_amount',pr->>'booking_payable','booking_gross',pr->>'booking_gross');
 SELECT COALESCE(sh.work_started_on,f.work_started_on) INTO work FROM shops sh JOIN floors f ON f.id=sh.floor_id WHERE sh.id=p_shop;
 INSERT INTO sales(customer_id,shop_id,officer_id,list_price,discount_pct,net_price,discount_policy_id,sold_on,
 additional_discount_amount,corner_premium_pct,corner_premium_amount,pricing_rate,pricing_source,corner_classification,backdate_reason,public_notes,staged_plan,discount_basis,booking_gross)
 VALUES(p_customer,p_shop,p_officer,(pr->>'list_price')::numeric,(pr->>'discount_pct')::numeric,(pr->>'net_price')::numeric,(pr->>'policy_id')::int,p_date,
 p_additional,(pr->>'corner_premium_pct')::numeric,(pr->>'corner_premium_amount')::numeric,(pr->>'rate_per_sqft')::numeric,
 CASE WHEN p_rate IS NULL THEN 'inventory' ELSE 'historical_entry' END,(pr->>'corner_classification')::boolean,p_backdate,COALESCE(p_notes,''),p_plan,'booking',(pr->>'booking_gross')::numeric) RETURNING id INTO v_id;
 IF p_plan ? 'payments' THEN
  INSERT INTO installments(sale_id,seq,kind,due_date,amount) SELECT v_id,r.* FROM fn_special_schedule((pr->>'net_price')::numeric,p_date,p_plan) r;
 ELSIF p_plan ? 'stages' THEN
  INSERT INTO installments(sale_id,seq,kind,due_date,amount) SELECT v_id,r.* FROM fn_staged_schedule((pr->>'net_price')::numeric,p_date,p_plan,work) r;
 ELSE
  -- Compatibility for existing clients; the new UI always sends a staged plan.
  INSERT INTO installments(sale_id,seq,kind,due_date,amount)
  SELECT v_id,seq,kind,CASE WHEN kind='booking' THEN p_date ELSE due_date END,amount FROM fn_flexible_schedule((pr->>'net_price')::numeric,
   fn_simple_plan((pr->>'net_price')::numeric-(p_plan->>'booking_amount')::numeric,(p_plan->>'booking_amount')::numeric,(p_plan->>'period_months')::int,p_plan->>'larger_installments',p_date));
 END IF;
 UPDATE sales SET road_facing_classification=(pr->>'road_facing_classification')::boolean,road_facing_direction=pr->>'road_facing_direction',road_facing_pct=(pr->>'road_facing_pct')::numeric,road_facing_amount=(pr->>'road_facing_amount')::numeric WHERE id=v_id;
 UPDATE shops SET status='booked' WHERE id=p_shop;
 PERFORM set_config('app.payment_backdate',COALESCE(p_backdate,''),true);
 PERFORM set_config('app.payment_note',COALESCE(p_payment->>'public_note',''),true);
 PERFORM fn_receive_payment(v_id,(p_plan->>'booking_amount')::numeric,p_payment->>'mode',p_payment->>'reference',p_date,actor,'booking');
 PERFORM fn_snapshot_sale(v_id,CASE WHEN p_plan ? 'payments' THEN 'Initial price and hand-entered payment schedule' ELSE 'Initial price and staged payment schedule' END,'created',p_plan);
 RETURN v_id;
END $$;

CREATE OR REPLACE FUNCTION fn_snapshot_sale(p_sale integer,p_reason text,p_source text,p_plan jsonb DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO sale_versions(sale_id,version,actor_id,reason,source,price,plan,schedule,business)
 SELECT s.id,s.revision,NULLIF(current_setting('app.actor_id',true),'')::int,p_reason,p_source,
 jsonb_build_object('list_price',s.list_price::text,'discount_pct',s.discount_pct::text,
 'percentage_discount_amount',round(CASE WHEN s.discount_basis='booking' THEN s.booking_gross ELSE s.original_property_price END*s.discount_pct/100,2)::text,
 'discount_basis',s.discount_basis,'booking_gross',s.booking_gross::text,
 'additional_discount_amount',s.additional_discount_amount::text,'discount_amount',(s.list_price+s.corner_premium_amount-s.net_price)::text,
 'corner_premium_amount',s.corner_premium_amount::text,'corner_premium_pct',s.corner_premium_pct::text,
 'road_facing_classification',s.road_facing_classification,'road_facing_direction',s.road_facing_direction,'road_facing_pct',s.road_facing_pct::text,'road_facing_amount',s.road_facing_amount::text,'rate_per_sqft',s.pricing_rate::text,'net_price',s.net_price::text,'discount_policy_id',s.discount_policy_id),COALESCE(p_plan,s.staged_plan),
 COALESCE((SELECT jsonb_agg(jsonb_build_object('installment_id',i.id,'seq',i.seq,'kind',i.kind,'due_date',i.due_date::text,'amount',i.amount::text,'paid_amount',i.paid_amount::text,'retired',i.retired) ORDER BY i.due_date NULLS LAST,i.seq) FROM installments i WHERE i.sale_id=s.id),'[]'),
 COALESCE((SELECT to_jsonb(b) FROM business_profile b WHERE id),'{}') FROM sales s WHERE s.id=p_sale;
END $$;

CREATE OR REPLACE VIEW v_sale_status AS
SELECT s.id AS sale_id, c.id AS customer_id, c.name AS customer, c.phone, c.whatsapp, c.opt_out,
       t.id AS type_id, t.name AS customer_type,
       sh.id AS shop_id, sh.shop_no, fl.id AS floor_id, fl.name AS floor, fl.sort_order AS floor_order,
       s.net_price, s.discount_pct, s.officer_id, o.name AS officer, s.sold_on, s.completed_on,
       a.received, a.balance, a.overdue_amount, a.pending_amount, a.max_days_late, a.next_due, a.fee_due,
       fn_sale_grace(s.id) AS grace_days,
       CASE WHEN a.balance = 0 THEN 'complete'
            WHEN a.overdue_amount > 0 THEN 'overdue'
            ELSE 'pending' END AS status,
       s.list_price,(s.list_price+s.corner_premium_amount+CASE WHEN s.road_facing_direction='premium' THEN s.road_facing_amount ELSE 0 END-s.net_price) AS discount_amount,s.discount_policy_id,s.revision,
       s.additional_discount_amount,round(CASE WHEN s.discount_basis='booking' THEN s.booking_gross ELSE s.original_property_price END*s.discount_pct/100,2) AS percentage_discount_amount,
       s.corner_premium_pct,s.corner_premium_amount,s.pricing_rate,s.pricing_source,s.public_notes,s.staged_plan,
       a.earlier_unpaid,a.month_unpaid,(a.earlier_unpaid+a.month_unpaid) AS due_this_month,
       s.discount_basis,s.booking_gross
  FROM sales s
  JOIN customers c ON c.id = s.customer_id
  JOIN customer_types t ON t.id = c.type_id
  JOIN shops sh ON sh.id = s.shop_id
  JOIN floors fl ON fl.id = sh.floor_id
  JOIN users o ON o.id = s.officer_id
  JOIN LATERAL (
    SELECT sum(v.paid_amount) AS received,
           sum(v.unpaid) AS balance,
           sum(CASE WHEN v.status = 'overdue' THEN v.unpaid ELSE 0 END) AS overdue_amount,
           sum(CASE WHEN v.status = 'pending' THEN v.unpaid ELSE 0 END) AS pending_amount,
           max(v.days_late) AS max_days_late,
           min(v.due_date) FILTER (WHERE v.unpaid > 0) AS next_due,
           sum(v.fee_due) AS fee_due,
           COALESCE(sum(v.unpaid) FILTER(WHERE v.due_date<date_trunc('month',current_date)::date),0) AS earlier_unpaid,
           COALESCE(sum(v.unpaid) FILTER(WHERE v.due_date>=date_trunc('month',current_date)::date AND v.due_date<(date_trunc('month',current_date)+interval '1 month')::date),0) AS month_unpaid
      FROM v_installment_status v WHERE v.sale_id = s.id
  ) a ON true
 WHERE s.status IN ('active', 'completed');

DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT p.oid::regprocedure signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app' AND p.proname IN ('fn_quote_sale','fn_create_staged_sale','fn_snapshot_sale') LOOP
 EXECUTE format('ALTER FUNCTION %s SET search_path=app,pg_catalog',r.signature);
 EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC',r.signature);
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='aero_runtime') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO aero_runtime',r.signature);END IF;
 END LOOP;
END $$;
