-- New entries only: historical prices, obligations, allocations and snapshots are untouched.
SET search_path=app,pg_catalog;
ALTER TABLE shops ADD COLUMN is_corner boolean;
ALTER TABLE shops ADD COLUMN corner_premium_pct numeric(6,2) NOT NULL DEFAULT 10 CHECK(corner_premium_pct BETWEEN 0 AND 100);
ALTER TABLE shops ADD COLUMN work_started_on date;
ALTER TABLE floors ADD COLUMN work_started_on date;
ALTER TABLE sales ADD COLUMN additional_discount_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK(additional_discount_amount>=0);
ALTER TABLE sales ADD COLUMN corner_premium_pct numeric(6,2) NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN corner_premium_amount numeric(14,2) NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN pricing_rate numeric(12,2);
ALTER TABLE sales ADD COLUMN pricing_source text;
ALTER TABLE sales ADD COLUMN corner_classification boolean;
ALTER TABLE sales ADD COLUMN backdate_reason text;
ALTER TABLE sales ADD COLUMN public_notes text NOT NULL DEFAULT '';
ALTER TABLE sales ADD COLUMN entry_at timestamptz;
ALTER TABLE sales ALTER COLUMN entry_at SET DEFAULT now();
ALTER TABLE sales ADD COLUMN staged_plan jsonb;
ALTER TABLE receipts ADD COLUMN backdate_reason text;
ALTER TABLE receipts ADD COLUMN public_note text NOT NULL DEFAULT '';
ALTER TABLE installments ALTER COLUMN due_date DROP NOT NULL;
ALTER TABLE installments DROP CONSTRAINT installments_kind_check;
ALTER TABLE installments ADD CONSTRAINT installments_kind_check CHECK(kind IN ('booking','installment','monthly','quarterly','semiannual','possession','custom','extra','allocation','confirmation','work_start'));
ALTER TABLE installments ADD CONSTRAINT only_work_may_be_undated CHECK(due_date IS NOT NULL OR kind='work_start');

CREATE TABLE construction_events(
 id bigserial PRIMARY KEY,floor_id integer REFERENCES floors(id),shop_id integer REFERENCES shops(id),
 effective_date date NOT NULL,reason text NOT NULL,actor_id integer NOT NULL REFERENCES users(id),
 correction boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now(),
 CHECK((floor_id IS NULL)<>(shop_id IS NULL)));
ALTER TABLE shops ADD COLUMN work_event_id bigint REFERENCES construction_events(id);
CREATE TRIGGER protect_construction_events BEFORE UPDATE OR DELETE ON construction_events FOR EACH ROW EXECUTE FUNCTION fn_immutable_history();
CREATE TRIGGER audit_construction_events AFTER INSERT ON construction_events FOR EACH ROW EXECUTE FUNCTION fn_audit();

CREATE FUNCTION fn_audit_corner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (OLD.is_corner,OLD.corner_premium_pct) IS DISTINCT FROM (NEW.is_corner,NEW.corner_premium_pct) THEN
  INSERT INTO audit_log(table_name,row_id,action,old_data,new_data,actor_user_id)
  VALUES('shops',NEW.id::text,'UPDATE',to_jsonb(OLD),to_jsonb(NEW)||jsonb_build_object('change_reason',current_setting('app.change_reason',true)),NULLIF(current_setting('app.actor_id',true),'')::integer);
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER audit_corner AFTER UPDATE OF is_corner,corner_premium_pct ON shops FOR EACH ROW EXECUTE FUNCTION fn_audit_corner();

CREATE TABLE terms_versions(
 id bigserial PRIMARY KEY,body text NOT NULL,notes text NOT NULL DEFAULT '',review_flags text NOT NULL DEFAULT '',
 published boolean NOT NULL DEFAULT false,actor_id integer REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now());
CREATE TRIGGER protect_terms_versions BEFORE UPDATE OR DELETE ON terms_versions FOR EACH ROW EXECUTE FUNCTION fn_immutable_history();
CREATE TABLE sale_documents(
 id bigserial PRIMARY KEY,sale_id integer NOT NULL REFERENCES sales(id),version integer NOT NULL,
 sale_revision integer NOT NULL,terms_id bigint NOT NULL REFERENCES terms_versions(id),
 snapshot jsonb NOT NULL,actor_id integer REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(sale_id,version));
CREATE TRIGGER protect_sale_documents BEFORE UPDATE OR DELETE ON sale_documents FOR EACH ROW EXECUTE FUNCTION fn_immutable_history();
CREATE TRIGGER audit_sale_documents AFTER INSERT ON sale_documents FOR EACH ROW EXECUTE FUNCTION fn_audit();
ALTER TABLE receipts ADD COLUMN sale_document_id bigint REFERENCES sale_documents(id);
ALTER TABLE receipts ADD COLUMN terms_version_id bigint REFERENCES terms_versions(id);

CREATE FUNCTION fn_quote_sale(p_customer integer,p_shop integer,p_discount numeric DEFAULT NULL,p_additional numeric DEFAULT 0,
 p_rate numeric DEFAULT NULL,p_date date DEFAULT current_date,p_sale integer DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE sh shops%ROWTYPE;s sales%ROWTYPE;pr record;base numeric;rate numeric;pct numeric;premium_pct numeric;premium numeric;discount numeric;net numeric;
BEGIN
 SELECT * INTO sh FROM shops WHERE id=p_shop;
 IF NOT FOUND THEN RAISE EXCEPTION 'Choose an existing shop'; END IF;
 IF p_sale IS NOT NULL THEN
  SELECT * INTO s FROM sales WHERE id=p_sale;
  IF s.id IS NULL OR s.customer_id<>p_customer OR s.shop_id<>p_shop THEN RAISE EXCEPTION 'Sale pricing identity does not match'; END IF;
  base:=s.original_property_price;rate:=s.pricing_rate;premium_pct:=s.corner_premium_pct;premium:=s.corner_premium_amount;
 ELSE
  IF p_date IS NULL OR p_date>current_date THEN RAISE EXCEPTION 'Booking date cannot be in the future'; END IF;
  IF p_rate IS NOT NULL AND p_date>=current_date THEN RAISE EXCEPTION 'Historical rates are available only for backdated sales'; END IF;
  rate:=COALESCE(p_rate,sh.rate_per_sqft);
  IF rate<=0 OR rate<>round(rate,2) THEN RAISE EXCEPTION 'Enter a positive rate with at most two decimal places'; END IF;
  base:=round(sh.area_sqft*rate,2);premium_pct:=CASE WHEN sh.is_corner THEN sh.corner_premium_pct ELSE 0 END;
  premium:=round(base*premium_pct/100,2);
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
 discount:=round(base*pct/100,2)+p_additional;
 IF discount>base THEN RAISE EXCEPTION 'Combined discounts cannot exceed the original property price'; END IF;
 net:=base-discount+premium;
 IF net<=0 THEN RAISE EXCEPTION 'Final property price must be positive'; END IF;
 RETURN jsonb_build_object('list_price',base::text,'discount_pct',pct::text,'percentage_discount_amount',round(base*pct/100,2)::text,
 'additional_discount_amount',p_additional::text,'discount_amount',discount::text,'net_price',net::text,
 'corner_premium_pct',premium_pct::text,'corner_premium_amount',premium::text,'corner_classification',CASE WHEN p_sale IS NULL THEN sh.is_corner ELSE s.corner_classification END,
 'rate_per_sqft',rate::text,'policy_id',pr.policy_id,'policy_source',CASE WHEN pr.policy_id IS NULL THEN 'manual' ELSE 'tenant_floor_policy' END);
END $$;

CREATE FUNCTION fn_staged_schedule(p_net numeric,p_anchor date,p_plan jsonb,p_work date DEFAULT NULL)
RETURNS TABLE(seq integer,kind text,due_date date,amount numeric) LANGUAGE plpgsql AS $$
DECLARE booking numeric:=(p_plan->>'booking_amount')::numeric;months integer:=(p_plan->>'period_months')::int;
 day integer:=COALESCE((p_plan->>'due_day')::int,10);k text;g jsonb;pct numeric;fixed numeric:=0;remainder numeric;weights numeric:=0;
 group_amount numeric;each_amount numeric;running numeric:=0;group_running numeric;count integer;freq integer;n integer;d date;m date;
 rows jsonb:='[]';j jsonb;idx integer:=0;last_kind text;weight numeric;last_total numeric:=0;
BEGIN
 IF p_net<=0 OR booking IS NULL OR booking<=0 OR booking>p_net THEN RAISE EXCEPTION 'Booking must be positive and no greater than the final price'; END IF;
 IF p_anchor IS NULL OR months IS NULL OR months<1 OR months>240 OR day<1 OR day>31 THEN RAISE EXCEPTION 'Choose 1–240 months and a due day from 1 to 31'; END IF;
 rows:=jsonb_build_array(jsonb_build_object('seq',0,'kind','booking','due_date',p_anchor,'amount',booking::text));
 running:=booking;
 IF booking<p_net THEN
 FOREACH k IN ARRAY ARRAY['allocation','confirmation','work_start','possession'] LOOP
  g:=p_plan->'stages'->k;pct:=COALESCE((g->>'percentage')::numeric,0);
  IF pct<0 OR pct>100 THEN RAISE EXCEPTION 'Stage percentages must be between 0 and 100'; END IF;
  group_amount:=round(p_net*pct/100,2);fixed:=fixed+group_amount;
  IF pct>0 THEN
   IF group_amount<=0 THEN RAISE EXCEPTION 'Stage amount is too small'; END IF;
   d:=CASE WHEN k='work_start' THEN CASE WHEN p_work IS NULL THEN NULL ELSE greatest(p_work,p_anchor) END ELSE (g->>'due_date')::date END;
   IF k<>'work_start' AND (d IS NULL OR d<p_anchor) THEN RAISE EXCEPTION 'Each enabled stage needs a due date on or after booking'; END IF;
   idx:=idx+1;rows:=rows||jsonb_build_array(jsonb_build_object('seq',idx,'kind',k,'due_date',d,'amount',group_amount::text));
  END IF;
 END LOOP;
 remainder:=p_net-booking-fixed;
 IF remainder<0 THEN RAISE EXCEPTION 'Booking and fixed stages exceed the final price'; END IF;
 IF remainder>0 THEN
  FOREACH k IN ARRAY ARRAY['monthly','quarterly','semiannual'] LOOP
   weight:=COALESCE((p_plan->'recurring'->>k)::numeric,0);
   IF weight<0 THEN RAISE EXCEPTION 'Recurring shares cannot be negative'; END IF;
   IF weight>0 THEN weights:=weights+weight;last_kind:=k; END IF;
  END LOOP;
  IF COALESCE((p_plan->'recurring'->>'monthly')::numeric,0)<=0 THEN RAISE EXCEPTION 'Monthly installments are required for a recurring balance'; END IF;
  FOREACH k IN ARRAY ARRAY['monthly','quarterly','semiannual'] LOOP
   weight:=COALESCE((p_plan->'recurring'->>k)::numeric,0);CONTINUE WHEN weight=0;
   freq:=CASE k WHEN 'quarterly' THEN 3 WHEN 'semiannual' THEN 6 ELSE 1 END;count:=months/freq;
   IF count=0 THEN RAISE EXCEPTION 'The period is too short for % payments',k; END IF;
   group_amount:=CASE WHEN k=last_kind THEN remainder-last_total ELSE round(remainder*weight/weights,2) END;
   last_total:=last_total+group_amount;each_amount:=trunc(group_amount/count,2);group_running:=0;
   IF each_amount<=0 THEN RAISE EXCEPTION 'Recurring amount is too small for the selected payment count'; END IF;
   FOR n IN 1..count LOOP
    m:=(date_trunc('month',p_anchor)+make_interval(months=>n*freq))::date;
    d:=m+(least(day,extract(day FROM m+interval '1 month - 1 day')::int)-1);
    amount:=CASE WHEN n=count THEN group_amount-group_running ELSE each_amount END;group_running:=group_running+amount;
    idx:=idx+1;rows:=rows||jsonb_build_array(jsonb_build_object('seq',idx,'kind',k,'due_date',d,'amount',amount::text));
   END LOOP;
  END LOOP;
 END IF;
 END IF;
 FOR j IN SELECT value FROM jsonb_array_elements(rows) LOOP
  seq:=(j->>'seq')::int;kind:=j->>'kind';due_date:=(j->>'due_date')::date;amount:=(j->>'amount')::numeric;RETURN NEXT;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION fn_snapshot_sale(p_sale integer,p_reason text,p_source text,p_plan jsonb DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO sale_versions(sale_id,version,actor_id,reason,source,price,plan,schedule,business)
 SELECT s.id,s.revision,NULLIF(current_setting('app.actor_id',true),'')::int,p_reason,p_source,
 jsonb_build_object('list_price',s.list_price::text,'discount_pct',s.discount_pct::text,
 'percentage_discount_amount',round(s.original_property_price*s.discount_pct/100,2)::text,
 'additional_discount_amount',s.additional_discount_amount::text,'discount_amount',(s.list_price+s.corner_premium_amount-s.net_price)::text,
 'corner_premium_amount',s.corner_premium_amount::text,'corner_premium_pct',s.corner_premium_pct::text,
 'rate_per_sqft',s.pricing_rate::text,'net_price',s.net_price::text,'discount_policy_id',s.discount_policy_id),COALESCE(p_plan,s.staged_plan),
 COALESCE((SELECT jsonb_agg(jsonb_build_object('installment_id',i.id,'seq',i.seq,'kind',i.kind,'due_date',i.due_date::text,'amount',i.amount::text,'paid_amount',i.paid_amount::text,'retired',i.retired) ORDER BY i.due_date NULLS LAST,i.seq) FROM installments i WHERE i.sale_id=s.id),'[]'),
 COALESCE((SELECT to_jsonb(b) FROM business_profile b WHERE id),'{}') FROM sales s WHERE s.id=p_sale;
END $$;

CREATE FUNCTION fn_create_staged_sale(p_customer integer,p_shop integer,p_officer integer,p_discount numeric,p_additional numeric,p_rate numeric,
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
 IF p_plan ? 'stages' THEN
  INSERT INTO installments(sale_id,seq,kind,due_date,amount) SELECT v_id,r.* FROM fn_staged_schedule((pr->>'net_price')::numeric,p_date,p_plan,work) r;
 ELSE
  -- Compatibility for existing clients; the new UI always sends a staged plan.
  INSERT INTO installments(sale_id,seq,kind,due_date,amount)
  SELECT v_id,seq,kind,CASE WHEN kind='booking' THEN p_date ELSE due_date END,amount FROM fn_flexible_schedule((pr->>'net_price')::numeric,
   fn_simple_plan((pr->>'net_price')::numeric-(p_plan->>'booking_amount')::numeric,(p_plan->>'booking_amount')::numeric,(p_plan->>'period_months')::int,p_plan->>'larger_installments',p_date));
 END IF;
 UPDATE shops SET status='booked' WHERE id=p_shop;
 PERFORM set_config('app.payment_backdate',COALESCE(p_backdate,''),true);
 PERFORM set_config('app.payment_note',COALESCE(p_payment->>'public_note',''),true);
 PERFORM fn_receive_payment(v_id,(p_plan->>'booking_amount')::numeric,p_payment->>'mode',p_payment->>'reference',p_date,actor,'booking');
 PERFORM fn_snapshot_sale(v_id,'Initial price and staged payment schedule','created',p_plan);
 RETURN v_id;
END $$;

CREATE FUNCTION fn_staged_revision_preview(p_sale integer,p_discount numeric,p_additional numeric,p_plan jsonb,p_include boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s sales%ROWTYPE;pr jsonb;paid numeric;locked numeric;remaining numeric;total numeric;rows jsonb:='[]';r record;value numeric;running numeric:=0;n integer:=0;cnt integer;generated jsonb;
BEGIN
 SELECT * INTO s FROM sales WHERE id=p_sale;
 IF s.id IS NULL OR s.status='cancelled' THEN RAISE EXCEPTION 'Choose a non-cancelled sale'; END IF;
 pr:=fn_quote_sale(s.customer_id,s.shop_id,p_discount,p_additional,NULL,s.sold_on,s.id);
 SELECT COALESCE(sum(paid_amount),0),COALESCE(sum(CASE WHEN due_date<=current_date AND NOT p_include THEN amount-paid_amount ELSE 0 END),0) INTO paid,locked FROM installments WHERE sale_id=p_sale;
 remaining:=(pr->>'net_price')::numeric-paid-locked;
 IF remaining<0 THEN RAISE EXCEPTION 'Price cannot cover confirmed principal and protected overdue obligations'; END IF;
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
 ELSE RAISE EXCEPTION 'Choose whether to keep dates or replace the plan'; END IF;
 RETURN pr||jsonb_build_object('expected_version',s.revision,'principal_received',paid::text,'protected_due',locked::text,'remaining',remaining::text,
 'schedule',rows,'before',(SELECT to_jsonb(v) FROM v_sale_status v WHERE sale_id=p_sale));
END $$;

CREATE FUNCTION fn_apply_staged_revision(p_sale integer,p_expected integer,p_discount numeric,p_additional numeric,p_plan jsonb,p_include boolean,p_reason text) RETURNS jsonb LANGUAGE plpgsql AS $$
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
 UPDATE sales SET net_price=(pr->>'net_price')::numeric,discount_pct=(pr->>'discount_pct')::numeric,additional_discount_amount=p_additional,staged_plan=CASE WHEN p_plan->>'mode'='replace' THEN p_plan ELSE staged_plan END,revision=revision+1 WHERE id=p_sale;
 PERFORM fn_refresh_sale(p_sale);PERFORM fn_snapshot_sale(p_sale,p_reason,'revision',p_plan);
 RETURN pr||jsonb_build_object('version',s.revision+1);
END $$;

CREATE FUNCTION fn_work_started(p_floor integer,p_shop integer,p_date date,p_reason text,p_correction boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE actor integer:=NULLIF(current_setting('app.actor_id',true),'')::int;event bigint;sh record;s record;affected jsonb:='[]';d date;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM users WHERE id=actor AND active AND role='admin') THEN RAISE EXCEPTION 'Only an admin may record construction events'; END IF;
 IF (p_floor IS NULL)=(p_shop IS NULL) OR p_date IS NULL OR p_date>current_date OR length(btrim(COALESCE(p_reason,'')))<3 THEN RAISE EXCEPTION 'Choose a floor or shop, an actual work date and a reason'; END IF;
 INSERT INTO construction_events(floor_id,shop_id,effective_date,reason,actor_id,correction) VALUES(p_floor,p_shop,p_date,p_reason,actor,p_correction) RETURNING id INTO event;
 IF p_floor IS NOT NULL THEN UPDATE floors SET work_started_on=CASE WHEN p_correction THEN p_date ELSE COALESCE(work_started_on,p_date) END WHERE id=p_floor;IF NOT FOUND THEN RAISE EXCEPTION 'Floor not found';END IF;END IF;
 FOR sh IN SELECT * FROM shops WHERE (p_shop IS NOT NULL AND id=p_shop) OR (p_floor IS NOT NULL AND floor_id=p_floor) ORDER BY id FOR UPDATE LOOP
  IF sh.work_started_on IS NOT NULL AND NOT p_correction THEN CONTINUE;END IF;
  IF p_correction AND p_floor IS NOT NULL AND EXISTS(SELECT 1 FROM construction_events e WHERE e.id=sh.work_event_id AND e.shop_id IS NOT NULL) THEN CONTINUE;END IF;
  FOR s IN SELECT * FROM sales WHERE shop_id=sh.id AND status IN ('active','completed') FOR UPDATE LOOP
   d:=greatest(s.sold_on,p_date);
   IF p_correction AND EXISTS(SELECT 1 FROM installments WHERE sale_id=s.id AND kind='work_start' AND NOT retired AND paid_amount>0 AND due_date IS DISTINCT FROM d) THEN RAISE EXCEPTION 'A paid work stage cannot be redated; use an authorized sale revision';END IF;
   UPDATE installments SET due_date=d WHERE sale_id=s.id AND kind='work_start' AND NOT retired AND (due_date IS NULL OR p_correction);
   IF FOUND THEN
    UPDATE sales SET revision=revision+1 WHERE id=s.id;
    PERFORM fn_refresh_sale(s.id);PERFORM fn_snapshot_sale(s.id,p_reason,'work_started');
    affected:=affected||jsonb_build_array(jsonb_build_object('sale_id',s.id,'shop_no',sh.shop_no,'due_date',d,'previous_version',s.revision));
   END IF;
  END LOOP;
  UPDATE shops SET work_started_on=p_date,work_event_id=event WHERE id=sh.id;
 END LOOP;
 IF p_shop IS NOT NULL AND NOT EXISTS(SELECT 1 FROM shops WHERE id=p_shop) THEN RAISE EXCEPTION 'Shop not found';END IF;
 RETURN jsonb_build_object('affected',affected,'effective_date',p_date,'floor_id',p_floor,'shop_id',p_shop);
END $$;

CREATE OR REPLACE FUNCTION fn_rebalance_future(p_sale integer,p_delta numeric,p_reason text,p_dates jsonb DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;v_total numeric;v_new_total numeric;v_left numeric;v_new numeric;v_seq integer;
BEGIN
 SELECT COALESCE(sum(amount-paid_amount),0) INTO v_total FROM installments WHERE sale_id=p_sale AND (due_date>current_date OR due_date IS NULL) AND NOT retired AND amount>paid_amount;
 v_new_total:=v_total+p_delta;
 IF v_new_total<0 THEN RAISE EXCEPTION 'Extra payment exceeds future principal'; END IF;
 v_left:=v_new_total;
 IF v_total=0 AND v_new_total>0 THEN
 IF p_dates IS NULL OR jsonb_array_length(p_dates)=0 THEN RAISE EXCEPTION 'Choose new future dates to restore the remaining debt'; END IF;
 SELECT COALESCE(max(seq),0) INTO v_seq FROM installments WHERE sale_id=p_sale;
 INSERT INTO installments(sale_id,seq,kind,due_date,amount) SELECT p_sale,v_seq+s.seq,'custom',s.due_date,s.amount FROM fn_flexible_schedule((SELECT net_price FROM sales WHERE id=p_sale),jsonb_build_object('custom',p_dates),v_new_total) s;
 IF EXISTS(SELECT 1 FROM installments WHERE sale_id=p_sale AND seq>v_seq AND due_date<=current_date) THEN RAISE EXCEPTION 'Replacement dates must be in the future'; END IF;
 RETURN;
 END IF;
 FOR r IN SELECT *,row_number() OVER(ORDER BY due_date,seq DESC) position,count(*) OVER() n FROM installments WHERE sale_id=p_sale AND (due_date>current_date OR due_date IS NULL) AND NOT retired AND amount>paid_amount ORDER BY due_date,seq DESC LOOP
  v_new:=CASE WHEN r.position=r.n THEN v_left ELSE trunc(v_new_total*(r.amount-r.paid_amount)/v_total,2) END;v_left:=v_left-v_new;
  INSERT INTO installment_adjustments(installment_id,sale_id,version,old_amount,new_amount,actor_id,reason) SELECT r.id,p_sale,revision+1,r.amount,r.paid_amount+v_new,NULLIF(current_setting('app.actor_id',true),'')::int,p_reason FROM sales WHERE id=p_sale;
  UPDATE installments SET amount=paid_amount+v_new,retired=(v_new=0 AND paid_amount=0) WHERE id=r.id;
 END LOOP;
END $$;

CREATE OR REPLACE FUNCTION fn_allocate_confirmed(p_receipt integer) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE r receipts%ROWTYPE;v_left numeric;x record;v_pay numeric;v_future numeric;v_id integer;v_seq integer;
BEGIN
 SELECT * INTO r FROM receipts WHERE id=p_receipt FOR UPDATE;
 IF r.confirmation_status<>'confirmed' OR r.is_reversed THEN RAISE EXCEPTION 'Only confirmed, unreversed payments can be allocated'; END IF;
 IF EXISTS(SELECT 1 FROM receipt_allocations WHERE receipt_id=p_receipt) THEN RAISE EXCEPTION 'Payment already allocated'; END IF;
 v_left:=r.amount;
 FOR x IN SELECT f.id,f.accrued-f.paid-f.waived due FROM late_fees f JOIN installments i ON i.id=f.installment_id WHERE i.sale_id=r.sale_id AND f.accrued>f.paid+f.waived ORDER BY i.due_date,i.seq FOR UPDATE OF f LOOP
  EXIT WHEN v_left<=0;v_pay:=least(v_left,x.due);UPDATE late_fees SET paid=paid+v_pay WHERE id=x.id;INSERT INTO receipt_allocations(receipt_id,fee_id,amount) VALUES(r.id,x.id,v_pay);v_left:=v_left-v_pay;
 END LOOP;
 FOR x IN SELECT * FROM installments WHERE sale_id=r.sale_id AND amount>paid_amount AND (r.purpose<>'extra' OR due_date<=current_date) ORDER BY due_date,seq FOR UPDATE LOOP
  EXIT WHEN v_left<=0;v_pay:=least(v_left,x.amount-x.paid_amount);UPDATE installments SET paid_amount=paid_amount+v_pay WHERE id=x.id;INSERT INTO receipt_allocations(receipt_id,installment_id,amount) VALUES(r.id,x.id,v_pay);v_left:=v_left-v_pay;
 END LOOP;
 IF r.purpose='extra' AND v_left>0 THEN
  SELECT COALESCE(sum(amount-paid_amount),0) INTO v_future FROM installments WHERE sale_id=r.sale_id AND (due_date>current_date OR due_date IS NULL);
  v_pay:=least(v_left,v_future);
  IF v_pay>0 THEN
   PERFORM fn_rebalance_future(r.sale_id,-v_pay,'Extra payment #'||r.id);
   SELECT COALESCE(max(seq),0)+1 INTO v_seq FROM installments WHERE sale_id=r.sale_id;
   INSERT INTO installments(sale_id,seq,kind,due_date,amount,paid_amount) VALUES(r.sale_id,v_seq,'extra',current_date,v_pay,v_pay) RETURNING id INTO v_id;
   INSERT INTO receipt_allocations(receipt_id,installment_id,amount) VALUES(r.id,v_id,v_pay);v_left:=v_left-v_pay;
  END IF;
 END IF;
 UPDATE receipts SET unallocated=v_left WHERE id=r.id;
 PERFORM fn_refresh_sale(r.sale_id);
 RETURN v_left;
END $$;

CREATE OR REPLACE FUNCTION fn_receive_payment(p_sale integer,p_amount numeric,p_mode text,p_reference text,p_date date,p_actor integer,p_purpose text DEFAULT 'ordinary') RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;s sales%ROWTYPE;
BEGIN
 SELECT * INTO s FROM sales WHERE id=p_sale FOR UPDATE;
 IF NOT FOUND OR s.status<>'active' THEN RAISE EXCEPTION 'Only active sales can receive payments'; END IF;
 IF COALESCE(p_date,current_date)<s.sold_on THEN RAISE EXCEPTION 'Payment cannot predate the sale';END IF;
 IF COALESCE(p_date,current_date)<current_date AND length(btrim(COALESCE(current_setting('app.payment_backdate',true),'')))<3 THEN RAISE EXCEPTION 'A reason is required for a past received date';END IF;
 IF p_mode NOT IN ('cash','bank','cheque','mom') OR p_purpose NOT IN ('booking','ordinary','extra') THEN RAISE EXCEPTION 'Invalid payment method or purpose'; END IF;
 IF p_mode IN ('cheque','mom') AND length(btrim(COALESCE(p_reference,'')))=0 THEN RAISE EXCEPTION 'Cheque or MoM reference is required'; END IF;
 IF p_date>current_date THEN RAISE EXCEPTION 'Payment received date cannot be in the future'; END IF;
 INSERT INTO receipts(sale_id,amount,mode,cheque_no,cheque_status,received_on,created_by,purpose,confirmation_status,confirmed_by,confirmed_at,business_snapshot)
 VALUES(p_sale,p_amount,p_mode,p_reference,CASE WHEN p_mode IN ('cheque','mom') THEN 'received' ELSE 'na' END,COALESCE(p_date,current_date),p_actor,p_purpose,CASE WHEN p_mode='cash' THEN 'confirmed' ELSE 'pending' END,CASE WHEN p_mode='cash' THEN p_actor END,CASE WHEN p_mode='cash' THEN now() END,COALESCE((SELECT to_jsonb(b) FROM business_profile b WHERE id),'{}')) RETURNING id INTO v_id;
 UPDATE receipts SET backdate_reason=NULLIF(current_setting('app.payment_backdate',true),''),public_note=COALESCE(current_setting('app.payment_note',true),''),sale_document_id=(SELECT id FROM sale_documents WHERE sale_id=p_sale ORDER BY version DESC LIMIT 1),terms_version_id=COALESCE((SELECT terms_id FROM sale_documents WHERE sale_id=p_sale ORDER BY version DESC LIMIT 1),(SELECT id FROM terms_versions WHERE published ORDER BY id DESC LIMIT 1)) WHERE id=v_id;
 IF p_mode='cash' THEN PERFORM fn_allocate_confirmed(v_id); END IF;
 -- Initial booking is snapshotted by the sale transaction, after allocation.
 IF p_purpose<>'booking' THEN
  UPDATE sales SET revision=revision+1 WHERE id=p_sale;
  PERFORM fn_snapshot_sale(p_sale,'Payment #'||v_id||' recorded','payment');
 END IF;
 RETURN v_id;
END $$;

CREATE OR REPLACE VIEW v_installment_status AS
SELECT i.id AS installment_id, i.sale_id, i.seq, i.kind, i.due_date, i.amount, i.paid_amount,
       i.amount - i.paid_amount AS unpaid,
       CASE WHEN i.paid_amount >= i.amount THEN 'complete'
            WHEN i.due_date IS NULL THEN 'awaiting_work'
            WHEN i.due_date < current_date THEN 'overdue'
            ELSE 'pending' END AS status,
       CASE WHEN i.paid_amount < i.amount THEN greatest(current_date - i.due_date, 0) ELSE 0 END AS days_late,
       COALESCE(f.accrued - f.paid - f.waived, 0) AS fee_due,
       f.id AS fee_id
  FROM installments i LEFT JOIN late_fees f ON f.installment_id = i.id;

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
       s.list_price,(s.list_price+s.corner_premium_amount-s.net_price) AS discount_amount,s.discount_policy_id,s.revision,
       s.additional_discount_amount,round(s.original_property_price*s.discount_pct/100,2) AS percentage_discount_amount,
       s.corner_premium_pct,s.corner_premium_amount,s.pricing_rate,s.pricing_source,s.public_notes,s.staged_plan,
       a.earlier_unpaid,a.month_unpaid,(a.earlier_unpaid+a.month_unpaid) AS due_this_month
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

-- Fixed search paths and privileges for the matching backend role.
DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT p.oid::regprocedure signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app' AND p.proname IN ('fn_audit_corner','fn_quote_sale','fn_staged_schedule','fn_create_staged_sale','fn_staged_revision_preview','fn_apply_staged_revision','fn_work_started','fn_snapshot_sale','fn_rebalance_future','fn_allocate_confirmed','fn_receive_payment') LOOP
 EXECUTE format('ALTER FUNCTION %s SET search_path=app,pg_catalog',r.signature);
 EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC',r.signature);
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='aero_runtime') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO aero_runtime',r.signature);END IF;
 END LOOP;
 REVOKE ALL ON construction_events,terms_versions,sale_documents FROM PUBLIC;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='aero_runtime') THEN
 GRANT SELECT,INSERT ON construction_events,terms_versions,sale_documents TO aero_runtime;
 GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA app TO aero_runtime;
 END IF;
END $$;

INSERT INTO terms_versions(body,notes,review_flags) VALUES($terms$AERO CITY CENTRE — TERMS & CONDITIONS
Draft transcription from the images supplied by the business. This is not a published terms version.

1. The name of the Project shall be “Aero City Centre” which is being constructed in Karachi.
2. The Unit(s) of the above project are offered for sale on ownership basis and shall be booked on first come FIRST served basis against payment basis only. The Terms & Conditions, Application Forms, Cost & Payment Schedule, Specification, Undertakings and the approved documents etc. shall be signed by the applicant (allottee), which will form part of the Contract/Agreement for allotment of the said Unit of the project.
3. The applicant shall pay all the installments as per schedule agreed.
4. The demand notice of payment and all other correspondence will be dispatched by post on the address of the applicant given in the application form. The Company shall not be responsible for non-delivery of communication if the applicant does not notify change of address in advance.
5. The possession and ownership of the Unit shall remain with the Company until full payment including service charges for utilities and documentation including transfer etc. are made by the applicant.
6. The allottee shall not sell, transfer or assign the Unit prior to taking over possession of the same, subject to written consent of the promoter / builder. Allowing such sale/transfer after recovering all the outstanding dues from the allottee, the builder shall charge towards TRANSFER FEE. [REVIEW: confirm the exact transfer-fee wording and applicable amount; no transfer workflow or fee is implemented.]
7. The applicant shall make the payment of installments within the period specified in the demand notice; otherwise a late payment charge will be levied for outstanding dues. If the applicant fails to pay the dues with late payment charges within the period specified in the final notice, the allocation will be liable to cancellation as per clause (8) of this form.
8. In case of failure on the part of the applicant to make payments within the prescribed period or after 7 days of FINAL NOTICE, the allocation/allotment will stand cancelled. The amount deposited by the applicant shall be refunded 12 months after completion of this project or after resale of the particular Unit. An amount equal to 10% of the total cost of the Unit agreed will be deducted from the refundable amount, as per byelaws of SCBA. [REVIEW: verify this transcription, authority reference and refund/cancellation wording. The app does not calculate refunds or this deduction.]
9. In case an applicant subsequently wishes to surrender his/her Unit or it stands cancelled on the basis of clause (8) above, the amount will be refunded after completion of this project and deduction of 10% of the total agreed price of the Unit will be made from the installment deposited by the applicant, being the service & establishment charges. [REVIEW: reconcile clauses 8 and 9; refund rules are not automated.]
10. The applicant will pay lease expenses, documentation charges, outer development charges and all other ancillary and miscellaneous expenses to the Company as determined by the Company for fulfillment of the formalities of various departments / agencies as and when asked by it, release of which is within the prescribed period of time. The cost of Unit does not include ground rent, lease execution, registration charges and legal expenses, electric, water and gas meter connection charges and/or internal/external development charges. The applicant and allottee shall pay such charges. [REVIEW: several words in this paragraph require source verification; unspecified charges are not implemented.]
11. (a) Prior to taking over possession of the Unit, 18 months advance expenses on account of service utilities, salaries of caretakers, security guards, plumbers, electricians etc., other administrative & overhead charges will be payable by the allottee on demand, as the Company shall be responsible for maintenance of project for a period of 18 months from the date of handing over the very FIRST POSSESSION.
    (b) The applicant will form a registered association before the end of the maintenance period, otherwise the Company will not be responsible after the end of maintenance period regarding common and general services and proper upkeep/cleanliness of the project. [REVIEW: confirm duration, wording and charges before publication.]
12. The construction of project is expected to be completed within the given time subject to the condition of Act of God, force majeure, strike, riots, war and other calamities, which are beyond the control of the Company. This shall also include change in fiscal policies of the Government. In such condition the builder shall be at liberty to revise/interrupt the construction schedule. [REVIEW: verify “revise/interrupt” against the source image.]
13. (a) The applicant shall be liable to pay every month or on demand from the concerned authorities, the excise and taxation dues, water conservancy charges, ground rent, service bills i.e. Electricity (token load or permanent load), gas, water and others, directly to the concerned authorities individually or collectively for forming an association or committee.
    (b) The Company accepts no responsibilities if rates/tariff charges by these concerned authorities are higher than the applicant's expectations. The applicant will make his/her own arrangement individually or collectively to settle these higher/inflated rates with the concerned authorities. [REVIEW: verify utility/association wording.]
14. The Company will make every effort to obtain permanent electric and gas connection and meters in the name of the individual allottee at the earliest by making timely payment of challans, estimates, connection charges etc. In the connection with these services, however the Company accepts no responsibility if the supply of any of the above mentioned services is delayed.
15. The applicant shall take over the physical possession of the Unit within 15 days of issuance of intimation letter by the Company, after clearance of all the outstanding dues and charges. In case of delay on the part of applicant, the Company shall charge penalty for care taking of his/her Unit. In case of any losses or damages of his/her booked Unit or fixture and fittings therein, due to theft, malicious acts, natural calamities/occurrences, antisocial activities, riots and forcible/illegal occupancy etc., the Company shall not be responsible and will be at the risk of the applicant. [REVIEW: penalty amount is unspecified and is not calculated by the app.]
16. The construction will be done according to the plan/specification; however changes in designing and/or layout of the Unit can be made by the Company if necessary.
17. The applicant shall not carry out any addition or alterations involving structures of the building within the Unit allotted to him/her (the structure includes Columns, Slabs and Beams), nor shall change the elevation / presentation / symmetry of the building under any circumstances. This restriction will also equally apply to the shop owners before and after the possession of the Unit.
18. The applicant agrees:
    (a) To permit the representative of the Company to enter into the Unit for ascertaining the observance of the covenants for laying, testing or service mains, cables, pipes, drains, service and other fittings, for the installation and repair of the electrical apparatus and fittings pertaining to all of such other services. [REVIEW: verify the wording of this subclause.]
    (b) Not to make any partitions, structural addition or any other alterations or deviation of any nature without the written consent of the Company.
    (c) Covered area of Unit includes circulation area, services area, wall, passages, corridors, staircase, balcony etc.
    (d) No extra work will be carried out by the Company on the request of applicant under any circumstances during the construction/finishing of the project.
    (e) The applicant will not misuse the amenities of the project which the Company will cover/encroach upon the open area. [REVIEW: source is unclear; replace this sentence with verified wording.]
    (f) To use the Unit for the purpose as specified and approved by the Company.
19. The Company shall have First lien, claim and charge on the Unit, its fixture, fitting and contents therein, in respect of any payment until the date payable by the applicant to the Company. [REVIEW: verify the exact lien/payment wording.]
20. The amount of loan is anticipated. The Company is prepared without any legal obligation on its part to assist the applicant/allottee to obtain loan from Islamic Bank or any other Financial Institutions. In any event the entire portion of loan by the Islamic Bank shall be subject to the availability of the funds and compliance with the requirements of the Islamic Bank by the applicant/allottee. In case the amount of loan is not made available for any reason whatsoever, in whole or in part, such whole or part of the amount of loan will be paid by the applicant/allottee to the Company in CASH strictly within the given period of the demand letter of the Company. [REVIEW: no financing or loan commitment is implemented.]
21. I/We undertake to provide whatever documents and credentials required by the financing agency for technical issue of the grant of loan. [REVIEW: verify the financing wording.]
22. I/We undertake to visit the office of the Company/Office of the Sub-Registrar as and when required for any signatures.
23. The booking of all Units will be provisional until final payment is cleared.
24. The use of exterior walls, front and common area is reserved by the Company for any commercial or other use at the discretion of the Company.
25. All serial numbers and/or other identification numbers and marking given in the layout plans, booking and/or allocation letter pertaining to Units are on an ad hoc, temporary and tentative basis and the Company reserves the right to amend/change or renumber the same if found necessary.
26. In case extra land is found, the extra amount will be charged accordingly. [REVIEW: no extra-land charge is calculated by the app.]
27. All the interior items / furniture / articles / fancy lights / kitchen items / fancy tiles / bathrooms, fancy fittings and ceiling are not included. [REVIEW: verify the exact exclusions.]
28. I/We confirm that I/We have fully read, understood the above terms and conditions and do hereby agree to abide by the same.

Signatures and handwritten financial figures in the supplied photos are intentionally not reproduced in this template.
$terms$,$notes$1. 10% discount on full cash payment. [REVIEW: the app allows editable discounts for installment sales too; confirm approved wording.]
2. All installments must be paid before the 10th of every month. [REVIEW: app defaults to a due date of the 10th, editable per sale.]
3. All extra charges will be payable within 180 days from booking. [REVIEW: only the configured corner premium is implemented; it is included in the staged property price.]
4. Documentation charges, lease, electric transformer, gas, electricity, water and sewerage connection charges etc. shall be payable by the allottee on demand and are not included in the mentioned cost. [REVIEW: unspecified charges are not calculated.]
5. Allocation of a unit shall remain provisional if payment is not received as per the decided schedule.
6. All discounts are subject to regular payment as per schedule. [REVIEW: the app does not automatically withdraw discounts.]
7. Terms and conditions in the Application Form are the essence of this payment schedule and the buyer undertakes to abide by them.$notes$,$flags$Verify the image transcription and every REVIEW marker; confirm project and contracting-party identity, notice method, refund/cancellation provisions, financing, utility charges, maintenance duration and discount conditions. These draft clauses do not create automated charges or policies.$flags$);
