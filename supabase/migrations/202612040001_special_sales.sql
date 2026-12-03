-- Special sales: payments entered by hand, with any remainder held without a due date.
-- New entries and revisions only; existing obligations and snapshots are untouched.
SET search_path=app,pg_catalog;
ALTER TABLE installments DROP CONSTRAINT installments_kind_check;
ALTER TABLE installments ADD CONSTRAINT installments_kind_check CHECK(kind IN ('booking','installment','monthly','quarterly','semiannual','possession','custom','extra','allocation','confirmation','work_start','unscheduled'));
ALTER TABLE installments DROP CONSTRAINT only_work_may_be_undated;
ALTER TABLE installments ADD CONSTRAINT only_work_may_be_undated CHECK(due_date IS NOT NULL OR kind IN ('work_start','unscheduled'));
ALTER TABLE installments ADD CONSTRAINT unscheduled_has_no_date CHECK(kind<>'unscheduled' OR due_date IS NULL);

-- Dated rows for hand-entered payments, then one undated row for whatever they leave over.
CREATE FUNCTION fn_special_rows(p_total numeric,p_payments jsonb,p_min date)
RETURNS TABLE(seq integer,kind text,due_date date,amount numeric) LANGUAGE plpgsql AS $$
DECLARE j jsonb;d date;value numeric;running numeric:=0;n integer:=0;
BEGIN
 IF p_payments IS NULL OR jsonb_typeof(p_payments)<>'array' OR jsonb_array_length(p_payments)>240 THEN RAISE EXCEPTION 'Enter no more than 240 payments'; END IF;
 FOR j IN SELECT e.value FROM jsonb_array_elements(p_payments) WITH ORDINALITY e(value,position) ORDER BY (e.value->>'due_date')::date,e.position LOOP
  d:=(j->>'due_date')::date;value:=(j->>'amount')::numeric;
  IF d IS NULL OR d<p_min THEN RAISE EXCEPTION 'Each payment needs a due date on or after %',to_char(p_min,'DD Mon YYYY'); END IF;
  IF value IS NULL OR value<=0 OR value<>round(value,2) THEN RAISE EXCEPTION 'Each payment needs a positive amount with at most two decimals'; END IF;
  running:=running+value;
  IF running>p_total THEN RAISE EXCEPTION 'Payments add up to more than the balance of %',p_total; END IF;
  n:=n+1;seq:=n;kind:='custom';due_date:=d;amount:=value;RETURN NEXT;
 END LOOP;
 IF p_total>running THEN seq:=n+1;kind:='unscheduled';due_date:=NULL;amount:=p_total-running;RETURN NEXT; END IF;
END $$;

CREATE FUNCTION fn_special_schedule(p_net numeric,p_anchor date,p_plan jsonb)
RETURNS TABLE(seq integer,kind text,due_date date,amount numeric) LANGUAGE plpgsql AS $$
DECLARE booking numeric:=(p_plan->>'booking_amount')::numeric;
BEGIN
 IF p_net<=0 OR booking IS NULL OR booking<=0 OR booking>p_net THEN RAISE EXCEPTION 'Booking must be positive and no greater than the final price'; END IF;
 IF p_anchor IS NULL THEN RAISE EXCEPTION 'Choose a booking date'; END IF;
 seq:=0;kind:='booking';due_date:=p_anchor;amount:=booking;RETURN NEXT;
 RETURN QUERY SELECT r.seq,r.kind,r.due_date,r.amount FROM fn_special_rows(p_net-booking,p_plan->'payments',p_anchor) r;
END $$;

CREATE OR REPLACE FUNCTION fn_create_staged_sale(p_customer integer,p_shop integer,p_officer integer,p_discount numeric,p_additional numeric,p_rate numeric,
 p_date date,p_backdate text,p_notes text,p_plan jsonb,p_payment jsonb) RETURNS integer LANGUAGE plpgsql AS $$
DECLARE pr jsonb;v_id integer;actor integer:=NULLIF(current_setting('app.actor_id',true),'')::int;work date;
BEGIN
 PERFORM 1 FROM shops WHERE id=p_shop AND status='available' FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Shop is not available'; END IF;
 IF p_date<current_date AND length(btrim(COALESCE(p_backdate,'')))<3 THEN RAISE EXCEPTION 'A reason is required for a past booking date'; END IF;
 pr:=fn_quote_sale(p_customer,p_shop,p_discount,p_additional,p_rate,p_date);
 SELECT COALESCE(sh.work_started_on,f.work_started_on) INTO work FROM shops sh JOIN floors f ON f.id=sh.floor_id WHERE sh.id=p_shop;
 INSERT INTO sales(customer_id,shop_id,officer_id,list_price,discount_pct,net_price,discount_policy_id,sold_on,
 additional_discount_amount,corner_premium_pct,corner_premium_amount,pricing_rate,pricing_source,corner_classification,backdate_reason,public_notes,staged_plan)
 VALUES(p_customer,p_shop,p_officer,(pr->>'list_price')::numeric,(pr->>'discount_pct')::numeric,(pr->>'net_price')::numeric,(pr->>'policy_id')::int,p_date,
 p_additional,(pr->>'corner_premium_pct')::numeric,(pr->>'corner_premium_amount')::numeric,(pr->>'rate_per_sqft')::numeric,
 CASE WHEN p_rate IS NULL THEN 'inventory' ELSE 'historical_entry' END,(pr->>'corner_classification')::boolean,p_backdate,COALESCE(p_notes,''),p_plan) RETURNING id INTO v_id;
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

CREATE OR REPLACE FUNCTION fn_staged_revision_preview(p_sale integer,p_discount numeric,p_additional numeric,p_plan jsonb,p_include boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s sales%ROWTYPE;pr jsonb;paid numeric;locked numeric;remaining numeric;total numeric;rows jsonb:='[]';r record;value numeric;running numeric:=0;n integer:=0;cnt integer;generated jsonb;
BEGIN
 SELECT * INTO s FROM sales WHERE id=p_sale;
 IF s.id IS NULL OR s.status='cancelled' THEN RAISE EXCEPTION 'Choose a non-cancelled sale'; END IF;
 pr:=fn_quote_sale(s.customer_id,s.shop_id,p_discount,p_additional,NULL,s.sold_on,s.id);
 SELECT COALESCE(sum(paid_amount),0),COALESCE(sum(CASE WHEN due_date<=current_date AND NOT p_include THEN amount-paid_amount ELSE 0 END),0) INTO paid,locked FROM installments WHERE sale_id=p_sale;
 remaining:=(pr->>'net_price')::numeric-paid-locked;
 IF remaining<0 THEN RAISE EXCEPTION 'Price cannot cover confirmed principal and protected overdue obligations'; END IF;
 IF p_plan->>'mode'='replace' AND s.staged_plan ? 'payments' THEN RAISE EXCEPTION 'Edit the payments of a special sale by hand'; END IF;
 IF p_plan->>'mode'='keep' THEN
  IF p_include THEN RAISE EXCEPTION 'Choose a replacement plan to move overdue payments'; END IF;
  SELECT COALESCE(sum(amount-paid_amount),0),count(*) INTO total,cnt FROM installments WHERE sale_id=p_sale AND NOT retired AND (due_date>current_date OR due_date IS NULL) AND amount>paid_amount;
  IF remaining>0 AND total=0 THEN RAISE EXCEPTION 'No future dates remain. Choose a replacement period'; END IF;
  FOR r IN SELECT * FROM installments WHERE sale_id=p_sale AND NOT retired AND (due_date>current_date OR due_date IS NULL) AND amount>paid_amount ORDER BY due_date NULLS LAST,seq,id LOOP
   n:=n+1;value:=CASE WHEN n=cnt THEN remaining-running ELSE round(remaining*(r.amount-r.paid_amount)/total,2) END;
   running:=running+value;
   IF value<0 THEN RAISE EXCEPTION 'Remaining balance is too small; choose a replacement plan'; END IF;
   IF value>0 THEN rows:=rows||jsonb_build_array(jsonb_build_object('seq',n,'kind',r.kind,'due_date',r.due_date,'amount',value::text));END IF;
  END LOOP;
 ELSIF p_plan->>'mode'='replace' THEN
  IF p_plan ? 'recurring' THEN
   -- Add a one-cent synthetic booking and matching net increment inside the generator.
   -- Excluding that booking leaves exactly the remaining principal; no booking is saved.
   IF remaining>0 THEN
    generated:=p_plan||jsonb_build_object('booking_amount','0.01','stages','{}'::jsonb);
    SELECT COALESCE(jsonb_agg(to_jsonb(x)||jsonb_build_object('amount',x.amount::text) ORDER BY x.seq),'[]') INTO rows FROM fn_staged_schedule(remaining+.01,current_date,generated,NULL) x WHERE x.kind<>'booking';
   END IF;
  ELSE
   generated:=fn_simple_plan(remaining,0,(p_plan->>'period_months')::int,p_plan->>'larger_installments');
   SELECT COALESCE(jsonb_agg(to_jsonb(x)||jsonb_build_object('amount',x.amount::text) ORDER BY x.seq),'[]') INTO rows FROM fn_flexible_schedule((pr->>'net_price')::numeric,generated,remaining) x;
  END IF;
 ELSIF p_plan->>'mode'='manual' THEN
  IF s.staged_plan IS NULL OR NOT s.staged_plan ? 'payments' THEN RAISE EXCEPTION 'Only a special sale can have hand-entered payments'; END IF;
  SELECT COALESCE(jsonb_agg(to_jsonb(x)||jsonb_build_object('amount',x.amount::text) ORDER BY x.seq),'[]') INTO rows FROM fn_special_rows(remaining,p_plan->'payments',current_date+1) x;
 ELSE RAISE EXCEPTION 'Choose whether to keep dates or replace the plan'; END IF;
 RETURN pr||jsonb_build_object('expected_version',s.revision,'principal_received',paid::text,'protected_due',locked::text,'remaining',remaining::text,
 'schedule',rows,'before',(SELECT to_jsonb(v) FROM v_sale_status v WHERE sale_id=p_sale));
END $$;

CREATE OR REPLACE FUNCTION fn_apply_staged_revision(p_sale integer,p_expected integer,p_discount numeric,p_additional numeric,p_plan jsonb,p_include boolean,p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s sales%ROWTYPE;pr jsonb;r record;sequence integer;actor integer:=NULLIF(current_setting('app.actor_id',true),'')::int;
BEGIN
 SELECT * INTO s FROM sales WHERE id=p_sale FOR UPDATE;
 IF s.revision IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'Sale changed; refresh the preview'; END IF;
 IF length(btrim(COALESCE(p_reason,'')))<3 THEN RAISE EXCEPTION 'A reason is required'; END IF;
 IF p_include AND NOT EXISTS(SELECT 1 FROM users WHERE id=actor AND active AND role IN ('admin','manager')) THEN RAISE EXCEPTION 'Only an admin or manager may move overdue payments'; END IF;
 pr:=fn_staged_revision_preview(p_sale,p_discount,p_additional,p_plan,p_include);
 FOR r IN SELECT * FROM installments WHERE sale_id=p_sale AND NOT retired AND (p_include OR due_date>current_date OR due_date IS NULL) AND (amount>paid_amount OR due_date>current_date) FOR UPDATE LOOP
  INSERT INTO installment_adjustments(installment_id,sale_id,version,old_amount,new_amount,actor_id,reason) VALUES(r.id,p_sale,s.revision+1,r.amount,r.paid_amount,actor,p_reason);
  UPDATE installments SET amount=paid_amount,retired=true WHERE id=r.id;
 END LOOP;
 SELECT COALESCE(max(seq),0) INTO sequence FROM installments WHERE sale_id=p_sale;
 INSERT INTO installments(sale_id,seq,kind,due_date,amount) SELECT p_sale,sequence+row_number() OVER()::int,x->>'kind',(x->>'due_date')::date,(x->>'amount')::numeric FROM jsonb_array_elements(pr->'schedule') x;
 UPDATE sales SET net_price=(pr->>'net_price')::numeric,discount_pct=(pr->>'discount_pct')::numeric,additional_discount_amount=p_additional,staged_plan=CASE p_plan->>'mode' WHEN 'replace' THEN p_plan WHEN 'manual' THEN staged_plan||jsonb_build_object('payments',p_plan->'payments') ELSE staged_plan END,revision=revision+1 WHERE id=p_sale;
 PERFORM fn_refresh_sale(p_sale);PERFORM fn_snapshot_sale(p_sale,p_reason,'revision',p_plan);
 RETURN pr||jsonb_build_object('version',s.revision+1);
END $$;

CREATE OR REPLACE VIEW v_installment_status AS
SELECT i.id AS installment_id, i.sale_id, i.seq, i.kind, i.due_date, i.amount, i.paid_amount,
       i.amount - i.paid_amount AS unpaid,
       CASE WHEN i.paid_amount >= i.amount THEN 'complete'
            WHEN i.kind='unscheduled' THEN 'unscheduled'
            WHEN i.due_date IS NULL THEN 'awaiting_work'
            WHEN i.due_date < current_date THEN 'overdue'
            ELSE 'pending' END AS status,
       CASE WHEN i.paid_amount < i.amount THEN greatest(current_date - i.due_date, 0) ELSE 0 END AS days_late,
       COALESCE(f.accrued - f.paid - f.waived, 0) AS fee_due,
       f.id AS fee_id
  FROM installments i LEFT JOIN late_fees f ON f.installment_id = i.id;

-- CREATE OR REPLACE clears per-function settings, so restore them with the privileges.
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT p.oid::regprocedure signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app' AND p.proname IN ('fn_special_rows','fn_special_schedule','fn_create_staged_sale','fn_staged_revision_preview','fn_apply_staged_revision') LOOP
 EXECUTE format('ALTER FUNCTION %s SET search_path=app,pg_catalog',r.signature);
 EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC',r.signature);
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='aero_runtime') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO aero_runtime',r.signature);END IF;
 END LOOP;
END $$;
