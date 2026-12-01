SET search_path=app,pg_catalog;

ALTER TABLE sales ADD COLUMN revision integer NOT NULL DEFAULT 1;
ALTER TABLE installments DROP CONSTRAINT installments_kind_check;
ALTER TABLE installments ADD CONSTRAINT installments_kind_check CHECK(kind IN ('booking','installment','monthly','quarterly','semiannual','possession','custom','extra'));
ALTER TABLE installments DROP CONSTRAINT installments_amount_check;
ALTER TABLE installments ADD CONSTRAINT installments_amount_check CHECK(amount>=0);
ALTER TABLE installments ADD COLUMN retired boolean NOT NULL DEFAULT false;
ALTER TABLE receipts DROP CONSTRAINT receipts_mode_check;
ALTER TABLE receipts ADD CONSTRAINT receipts_mode_check CHECK(mode IN ('cash','bank','cheque','mom'));
ALTER TABLE receipts ADD COLUMN confirmation_status text NOT NULL DEFAULT 'confirmed' CHECK(confirmation_status IN ('pending','confirmed','rejected'));
ALTER TABLE receipts ADD COLUMN purpose text NOT NULL DEFAULT 'ordinary' CHECK(purpose IN ('ordinary','extra','booking'));
ALTER TABLE receipts ADD COLUMN confirmed_by integer REFERENCES users(id);
ALTER TABLE receipts ADD COLUMN confirmed_at timestamptz;
ALTER TABLE receipts ADD COLUMN rejection_reason text;
ALTER TABLE receipts ADD COLUMN business_snapshot jsonb NOT NULL DEFAULT '{}';
UPDATE receipts SET confirmation_status=CASE WHEN cheque_status IN ('received','bounced') THEN 'pending' ELSE 'confirmed' END;
CREATE INDEX ix_receipts_pending ON receipts(id) WHERE confirmation_status='pending' AND NOT is_reversed;
CREATE INDEX ix_allocations_installment ON receipt_allocations(installment_id) WHERE installment_id IS NOT NULL;
CREATE INDEX ix_allocations_fee ON receipt_allocations(fee_id) WHERE fee_id IS NOT NULL;

CREATE TABLE sale_versions (
 id bigserial PRIMARY KEY,sale_id integer NOT NULL REFERENCES sales(id),version integer NOT NULL,
 actor_id integer REFERENCES users(id),created_at timestamptz NOT NULL DEFAULT now(),reason text NOT NULL,
 source text NOT NULL,price jsonb NOT NULL,plan jsonb,schedule jsonb NOT NULL,business jsonb NOT NULL,
 UNIQUE(sale_id,version)
);
CREATE TABLE installment_adjustments (
 id bigserial PRIMARY KEY,installment_id integer NOT NULL REFERENCES installments(id),
 sale_id integer NOT NULL REFERENCES sales(id),version integer NOT NULL,
 old_amount numeric(14,2) NOT NULL,new_amount numeric(14,2) NOT NULL,
 actor_id integer REFERENCES users(id),reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE shop_rate_history (
 id bigserial PRIMARY KEY,shop_id integer NOT NULL REFERENCES shops(id),old_rate numeric(12,2),new_rate numeric(12,2) NOT NULL,
 actor_id integer REFERENCES users(id),reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ix_shop_rate_history ON shop_rate_history(shop_id,id DESC);
CREATE FUNCTION fn_immutable_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Financial history cannot be edited or deleted'; END $$;
CREATE TRIGGER protect_sale_versions BEFORE UPDATE OR DELETE ON sale_versions FOR EACH ROW EXECUTE FUNCTION fn_immutable_history();
CREATE TRIGGER protect_installment_adjustments BEFORE UPDATE OR DELETE ON installment_adjustments FOR EACH ROW EXECUTE FUNCTION fn_immutable_history();
CREATE TRIGGER protect_shop_rates BEFORE UPDATE OR DELETE ON shop_rate_history FOR EACH ROW EXECUTE FUNCTION fn_immutable_history();

CREATE FUNCTION fn_snapshot_sale(p_sale integer,p_reason text,p_source text,p_plan jsonb DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO sale_versions(sale_id,version,actor_id,reason,source,price,plan,schedule,business)
 SELECT s.id,s.revision,NULLIF(current_setting('app.actor_id',true),'')::integer,p_reason,p_source,
 jsonb_build_object('list_price',s.list_price::text,'discount_pct',s.discount_pct::text,'discount_amount',(s.list_price-s.net_price)::text,'net_price',s.net_price::text,'discount_policy_id',s.discount_policy_id),p_plan,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('installment_id',i.id,'seq',i.seq,'kind',i.kind,'due_date',i.due_date::text,'amount',i.amount::text,'paid_amount',i.paid_amount::text,'retired',i.retired) ORDER BY i.due_date,i.seq) FROM installments i WHERE i.sale_id=s.id),'[]'),
 COALESCE((SELECT to_jsonb(b) FROM business_profile b WHERE id),'{}') FROM sales s WHERE s.id=p_sale;
END $$;
CREATE FUNCTION fn_install_flexible_baselines() RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;
BEGIN
 IF EXISTS(SELECT 1 FROM sales s WHERE abs(s.net_price-COALESCE((SELECT sum(i.amount) FROM installments i WHERE i.sale_id=s.id),0))>.001) THEN
   RAISE EXCEPTION 'Conversion stopped: a sale price does not reconcile with its schedule';
 END IF;
 IF EXISTS(SELECT 1 FROM installments i WHERE i.paid_amount<>COALESCE((SELECT sum(a.amount) FROM receipt_allocations a JOIN receipts rr ON rr.id=a.receipt_id WHERE a.installment_id=i.id AND NOT rr.is_reversed),0)) THEN
   RAISE EXCEPTION 'Conversion stopped: principal allocations do not reconcile';
 END IF;
 IF EXISTS(SELECT 1 FROM late_fees f WHERE f.paid<>COALESCE((SELECT sum(a.amount) FROM receipt_allocations a JOIN receipts rr ON rr.id=a.receipt_id WHERE a.fee_id=f.id AND NOT rr.is_reversed),0)) THEN
   RAISE EXCEPTION 'Conversion stopped: fee allocations do not reconcile';
 END IF;
 IF EXISTS(SELECT 1 FROM receipts rr WHERE NOT rr.is_reversed AND rr.cheque_status NOT IN ('received','bounced') AND rr.amount<>rr.unallocated+COALESCE((SELECT sum(a.amount) FROM receipt_allocations a WHERE a.receipt_id=rr.id),0)) THEN
   RAISE EXCEPTION 'Conversion stopped: receipt allocations and advances do not reconcile';
 END IF;
 IF EXISTS(SELECT 1 FROM sales WHERE status IN ('active','completed') GROUP BY shop_id HAVING count(*)>1) THEN
   RAISE EXCEPTION 'Conversion stopped: a shop has more than one active or completed sale';
 END IF;
 FOR r IN SELECT id FROM sales s WHERE NOT EXISTS(SELECT 1 FROM sale_versions v WHERE v.sale_id=s.id) LOOP
   PERFORM fn_snapshot_sale(r.id,'Exact historical baseline; earlier price changes unknown','legacy');
 END LOOP;
 INSERT INTO shop_rate_history(shop_id,new_rate,reason) SELECT id,rate_per_sqft,'Historical baseline; earlier rates unknown' FROM shops s WHERE NOT EXISTS(SELECT 1 FROM shop_rate_history h WHERE h.shop_id=s.id);
END $$;
SELECT fn_install_flexible_baselines();
CREATE UNIQUE INDEX one_live_sale_per_shop ON sales(shop_id) WHERE status IN ('active','completed');

CREATE FUNCTION fn_track_shop_rate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='INSERT' OR NEW.rate_per_sqft IS DISTINCT FROM OLD.rate_per_sqft THEN
 INSERT INTO shop_rate_history(shop_id,old_rate,new_rate,actor_id,reason) VALUES(NEW.id,CASE WHEN TG_OP='UPDATE' THEN OLD.rate_per_sqft END,NEW.rate_per_sqft,NULLIF(current_setting('app.actor_id',true),'')::int,COALESCE(NULLIF(current_setting('app.change_reason',true),''),'Initial inventory rate'));
 END IF; RETURN NEW;
END $$;
CREATE TRIGGER track_shop_rate AFTER INSERT OR UPDATE OF rate_per_sqft ON shops FOR EACH ROW EXECUTE FUNCTION fn_track_shop_rate();

-- Both preview and commit call this routine. Percentages refer to the full net price,
-- while p_expected is the unpaid portion being replaced on a revision.
CREATE FUNCTION fn_flexible_schedule(p_net numeric,p_plan jsonb,p_expected numeric DEFAULT NULL)
RETURNS TABLE(seq integer,kind text,due_date date,amount numeric) LANGUAGE plpgsql AS $$
DECLARE g jsonb;j jsonb;v_rows jsonb:='[]';v_total numeric:=0;v_amount numeric;v_each numeric;
 v_booking numeric:=COALESCE((p_plan->>'booking_amount')::numeric,0);v_count integer;v_date date;v_freq integer;v_seq integer:=0;v_diff numeric;v_expected numeric:=COALESCE(p_expected,p_net);n integer;
BEGIN
 IF p_net<=0 OR v_booking<0 THEN RAISE EXCEPTION 'Price must be positive and booking cannot be negative'; END IF;
 IF v_booking>0 THEN
 v_rows:=v_rows||jsonb_build_array(jsonb_build_object('seq',0,'kind','booking','due_date',current_date,'amount',v_booking));v_total:=v_booking;
 END IF;
 FOR g IN SELECT value FROM jsonb_array_elements(COALESCE(p_plan->'groups','[]')) LOOP
  IF g->>'kind' NOT IN ('monthly','quarterly','semiannual','possession','custom') THEN RAISE EXCEPTION 'Unknown payment group'; END IF;
  v_count:=COALESCE((g->>'count')::integer,1);
  IF v_count<1 OR v_count>240 THEN RAISE EXCEPTION 'Each group needs 1 to 240 payments'; END IF;
  v_freq:=CASE g->>'kind' WHEN 'quarterly' THEN 3 WHEN 'semiannual' THEN 6 ELSE 1 END;
  v_date:=(g->>'first_due')::date;
  IF v_date IS NULL THEN RAISE EXCEPTION 'First due date is required'; END IF;
  v_amount:=CASE WHEN g ? 'amount' THEN (g->>'amount')::numeric ELSE p_net*(g->>'percentage')::numeric/100 END;
  IF v_amount IS NULL OR v_amount<=0 OR v_amount>p_net THEN RAISE EXCEPTION 'Payment group amount must be positive and no greater than the net price'; END IF;
  v_total:=v_total+v_amount;v_each:=trunc(v_amount/v_count,2);
  IF v_each<=0 THEN RAISE EXCEPTION 'Payment amount is too small for this payment count'; END IF;
  FOR n IN 1..v_count LOOP
   v_seq:=v_seq+1;
   v_rows:=v_rows||jsonb_build_array(jsonb_build_object('seq',v_seq,'kind',g->>'kind','due_date',(v_date+make_interval(months=>(n-1)*v_freq))::date,'amount',CASE WHEN n=v_count THEN round(v_amount-v_each*(v_count-1),2) ELSE v_each END));
  END LOOP;
 END LOOP;
 FOR g IN SELECT value FROM jsonb_array_elements(COALESCE(p_plan->'custom','[]')) LOOP
  v_amount:=CASE WHEN g ? 'amount' THEN (g->>'amount')::numeric ELSE p_net*(g->>'percentage')::numeric/100 END;
  v_date:=(g->>'due_date')::date;
  IF v_amount IS NULL OR v_amount<=0 OR v_date IS NULL THEN RAISE EXCEPTION 'Custom payments need a positive amount and date'; END IF;
  v_total:=v_total+v_amount;v_seq:=v_seq+1;
  v_rows:=v_rows||jsonb_build_array(jsonb_build_object('seq',v_seq,'kind','custom','due_date',v_date,'amount',round(v_amount,2)));
 END LOOP;
 IF abs(v_total-v_expected)>.000001 THEN RAISE EXCEPTION 'Schedule totals % but must account for exactly % of principal',v_total,v_expected; END IF;
 IF jsonb_array_length(v_rows)>1000 THEN RAISE EXCEPTION 'A schedule can contain at most 1000 payments'; END IF;
 IF v_expected>0 AND jsonb_array_length(v_rows)=0 THEN RAISE EXCEPTION 'Choose payment dates for the remaining balance'; END IF;
 SELECT v_expected-COALESCE(sum((x->>'amount')::numeric),0) INTO v_diff FROM jsonb_array_elements(v_rows) x;
 FOR j IN SELECT value FROM jsonb_array_elements(v_rows) LOOP
  seq:=(j->>'seq')::int;kind:=j->>'kind';due_date:=(j->>'due_date')::date;amount:=(j->>'amount')::numeric;
  IF j=v_rows->(jsonb_array_length(v_rows)-1) THEN amount:=amount+v_diff; END IF;
  IF amount<=0 THEN RAISE EXCEPTION 'Every payment must be positive after rounding'; END IF;
  RETURN NEXT;
 END LOOP;
END $$;

CREATE FUNCTION fn_sale_price(p_customer integer,p_shop integer,p_base numeric DEFAULT NULL,p_discount numeric DEFAULT NULL)
RETURNS TABLE(list_price numeric,discount_pct numeric,net_price numeric,discount_amount numeric,policy_id integer,rate_per_sqft numeric) LANGUAGE plpgsql AS $$
DECLARE v_type integer;v_floor integer;v_tenant boolean;
BEGIN
 SELECT c.type_id INTO v_type FROM customers c WHERE id=p_customer FOR SHARE;
 SELECT s.floor_id,s.rate_per_sqft,COALESCE(p_base,round(s.area_sqft*s.rate_per_sqft,0)) INTO v_floor,rate_per_sqft,list_price FROM shops s WHERE id=p_shop;
 IF v_type IS NULL OR v_floor IS NULL THEN RAISE EXCEPTION 'Choose an existing customer and shop'; END IF;
 SELECT EXISTS(SELECT 1 FROM tenant_discount_policy_types t WHERE t.type_id=v_type) INTO v_tenant;
 IF v_tenant THEN
 SELECT d.id,d.discount_pct INTO policy_id,discount_pct FROM tenant_floor_discounts d WHERE d.type_id=v_type AND d.floor_id=v_floor;
 IF policy_id IS NULL THEN RAISE EXCEPTION 'Tenant sales are not allowed on this floor'; END IF;
 IF p_discount IS NOT NULL AND p_discount<>discount_pct THEN RAISE EXCEPTION 'Tenant discount is fixed by the floor policy'; END IF;
 ELSE discount_pct:=COALESCE(p_discount,10);policy_id:=NULL; END IF;
 IF list_price<=0 OR discount_pct<0 OR discount_pct>=100 THEN RAISE EXCEPTION 'Base price must be positive and discount must be below 100 percent'; END IF;
 IF discount_pct<>round(discount_pct,2) THEN RAISE EXCEPTION 'Discount supports at most two decimal places'; END IF;
 net_price:=round(list_price*(1-discount_pct/100),0);discount_amount:=list_price-net_price;
 IF net_price<=0 THEN RAISE EXCEPTION 'Net price must be positive'; END IF;
 RETURN NEXT;
END $$;

CREATE FUNCTION fn_create_flexible_sale(p_customer integer,p_shop integer,p_officer integer,p_base numeric,p_discount numeric,p_plan jsonb,p_payment jsonb)
RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;pr record;v_booking numeric:=(p_plan->>'booking_amount')::numeric;v_status text;v_actor integer:=NULLIF(current_setting('app.actor_id',true),'')::int;
BEGIN
 SELECT status INTO v_status FROM shops WHERE id=p_shop FOR UPDATE;
 IF v_status IS DISTINCT FROM 'available' THEN RAISE EXCEPTION 'Shop is not available'; END IF;
 SELECT * INTO pr FROM fn_sale_price(p_customer,p_shop,p_base,p_discount);
 IF v_booking IS NULL OR v_booking<=0 OR v_booking>pr.net_price THEN RAISE EXCEPTION 'Booking must be positive and no greater than the net price'; END IF;
 INSERT INTO sales(customer_id,shop_id,officer_id,list_price,discount_pct,net_price,discount_policy_id) VALUES(p_customer,p_shop,p_officer,pr.list_price,pr.discount_pct,pr.net_price,pr.policy_id) RETURNING id INTO v_id;
 INSERT INTO installments(sale_id,seq,kind,due_date,amount) SELECT v_id,s.* FROM fn_flexible_schedule(pr.net_price,p_plan) s;
 UPDATE shops SET status='booked' WHERE id=p_shop;
 PERFORM fn_receive_payment(v_id,v_booking,p_payment->>'mode',p_payment->>'reference',COALESCE((p_payment->>'received_on')::date,current_date),v_actor,'booking');
 PERFORM fn_snapshot_sale(v_id,'Initial agreed price and payment schedule','created',p_plan);
 RETURN v_id;
END $$;

CREATE FUNCTION fn_revision_preview(p_sale integer,p_base numeric,p_discount numeric,p_plan jsonb,p_include_overdue boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s sales%ROWTYPE;pr record;v_paid numeric;v_locked numeric;v_remaining numeric;v_schedule jsonb;
BEGIN
 SELECT * INTO s FROM sales WHERE id=p_sale;
 IF NOT FOUND OR s.status='cancelled' THEN RAISE EXCEPTION 'Choose a non-cancelled sale'; END IF;
 SELECT * INTO pr FROM fn_sale_price(s.customer_id,s.shop_id,COALESCE(p_base,s.list_price),COALESCE(p_discount,s.discount_pct));
 SELECT COALESCE(sum(paid_amount),0),COALESCE(sum(CASE WHEN due_date<=current_date AND NOT p_include_overdue THEN amount-paid_amount ELSE 0 END),0) INTO v_paid,v_locked FROM installments WHERE sale_id=p_sale;
 IF pr.net_price<v_paid THEN RAISE EXCEPTION 'Net price cannot be less than confirmed principal already received (%)',v_paid; END IF;
 v_remaining:=pr.net_price-v_paid-v_locked;
 IF v_remaining<0 THEN RAISE EXCEPTION 'Price cannot cover paid principal and protected overdue obligations'; END IF;
 IF COALESCE((p_plan->>'booking_amount')::numeric,0)<>0 THEN RAISE EXCEPTION 'Revisions cannot add another booking obligation'; END IF;
 SELECT COALESCE(jsonb_agg(jsonb_build_object('seq',r.seq,'kind',r.kind,'due_date',r.due_date::text,'amount',r.amount::text) ORDER BY r.due_date,r.seq),'[]') INTO v_schedule FROM fn_flexible_schedule(pr.net_price,p_plan,v_remaining) r;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_schedule) r WHERE (r->>'due_date')::date<=current_date) THEN RAISE EXCEPTION 'Replacement payment dates must be in the future'; END IF;
 RETURN jsonb_build_object('expected_version',s.revision,'list_price',pr.list_price::text,'discount_pct',pr.discount_pct::text,'discount_amount',pr.discount_amount::text,'net_price',pr.net_price::text,'principal_received',v_paid::text,'protected_due',v_locked::text,'remaining',v_remaining::text,'schedule',v_schedule,'policy_id',pr.policy_id,'before',(SELECT to_jsonb(v) FROM v_sale_status v WHERE sale_id=p_sale));
END $$;

CREATE FUNCTION fn_apply_revision(p_sale integer,p_expected integer,p_base numeric,p_discount numeric,p_plan jsonb,p_include_overdue boolean,p_reason text)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s sales%ROWTYPE;v_preview jsonb;r record;v_seq integer;v_actor integer:=NULLIF(current_setting('app.actor_id',true),'')::int;
BEGIN
 SELECT * INTO s FROM sales WHERE id=p_sale FOR UPDATE;
 IF s.revision IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'Sale changed; refresh the preview before saving'; END IF;
 IF length(btrim(COALESCE(p_reason,'')))<3 THEN RAISE EXCEPTION 'A reason is required'; END IF;
 IF p_include_overdue AND NOT EXISTS(SELECT 1 FROM users WHERE id=v_actor AND active AND role IN ('admin','manager')) THEN RAISE EXCEPTION 'Only an admin or manager may move overdue payments'; END IF;
 v_preview:=fn_revision_preview(p_sale,p_base,p_discount,p_plan,p_include_overdue);
 -- Baseline is also installed for records imported after migrations.
 IF NOT EXISTS(SELECT 1 FROM sale_versions WHERE sale_id=p_sale) THEN PERFORM fn_snapshot_sale(p_sale,'Historical baseline; earlier revisions unknown','legacy'); END IF;
 FOR r IN SELECT * FROM installments WHERE sale_id=p_sale AND NOT retired AND (p_include_overdue OR due_date>current_date) AND (amount>paid_amount OR due_date>current_date) FOR UPDATE LOOP
  INSERT INTO installment_adjustments(installment_id,sale_id,version,old_amount,new_amount,actor_id,reason) VALUES(r.id,p_sale,s.revision+1,r.amount,r.paid_amount,v_actor,p_reason);
  UPDATE installments SET amount=paid_amount,retired=true WHERE id=r.id;
 END LOOP;
 SELECT COALESCE(max(seq),0) INTO v_seq FROM installments WHERE sale_id=p_sale;
 INSERT INTO installments(sale_id,seq,kind,due_date,amount) SELECT p_sale,v_seq+(row_number() OVER())::int,x->>'kind',(x->>'due_date')::date,(x->>'amount')::numeric FROM jsonb_array_elements(v_preview->'schedule') x;
 UPDATE sales SET list_price=(v_preview->>'list_price')::numeric,net_price=(v_preview->>'net_price')::numeric,discount_pct=(v_preview->>'discount_pct')::numeric,discount_policy_id=(v_preview->>'policy_id')::int,revision=revision+1 WHERE id=p_sale;
 PERFORM fn_refresh_sale(p_sale);
 PERFORM fn_snapshot_sale(p_sale,p_reason,'revision',p_plan);
 RETURN v_preview||jsonb_build_object('version',s.revision+1);
END $$;

-- Rebalanced extra principal is represented by its own paid obligation. Existing
-- allocation targets remain intact; reductions/increases have immutable adjustments.
CREATE FUNCTION fn_rebalance_future(p_sale integer,p_delta numeric,p_reason text,p_dates jsonb DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r record;v_total numeric;v_new_total numeric;v_left numeric;v_new numeric;v_seq integer;
BEGIN
 SELECT COALESCE(sum(amount-paid_amount),0) INTO v_total FROM installments WHERE sale_id=p_sale AND due_date>current_date AND NOT retired AND amount>paid_amount;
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
 FOR r IN SELECT *,row_number() OVER(ORDER BY due_date,seq DESC) position,count(*) OVER() n FROM installments WHERE sale_id=p_sale AND due_date>current_date AND NOT retired AND amount>paid_amount ORDER BY due_date,seq DESC LOOP
  v_new:=CASE WHEN r.position=r.n THEN v_left ELSE trunc(v_new_total*(r.amount-r.paid_amount)/v_total,2) END;v_left:=v_left-v_new;
  INSERT INTO installment_adjustments(installment_id,sale_id,version,old_amount,new_amount,actor_id,reason) SELECT r.id,p_sale,revision+1,r.amount,r.paid_amount+v_new,NULLIF(current_setting('app.actor_id',true),'')::int,p_reason FROM sales WHERE id=p_sale;
  UPDATE installments SET amount=paid_amount+v_new,retired=(v_new=0 AND paid_amount=0) WHERE id=r.id;
 END LOOP;
END $$;

CREATE FUNCTION fn_allocate_confirmed(p_receipt integer) RETURNS numeric LANGUAGE plpgsql AS $$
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
  SELECT COALESCE(sum(amount-paid_amount),0) INTO v_future FROM installments WHERE sale_id=r.sale_id AND due_date>current_date;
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

CREATE FUNCTION fn_receive_payment(p_sale integer,p_amount numeric,p_mode text,p_reference text,p_date date,p_actor integer,p_purpose text DEFAULT 'ordinary') RETURNS integer LANGUAGE plpgsql AS $$
DECLARE v_id integer;s sales%ROWTYPE;
BEGIN
 SELECT * INTO s FROM sales WHERE id=p_sale FOR UPDATE;
 IF NOT FOUND OR s.status<>'active' THEN RAISE EXCEPTION 'Only active sales can receive payments'; END IF;
 IF p_mode NOT IN ('cash','bank','cheque','mom') OR p_purpose NOT IN ('booking','ordinary','extra') THEN RAISE EXCEPTION 'Invalid payment method or purpose'; END IF;
 IF p_mode IN ('cheque','mom') AND length(btrim(COALESCE(p_reference,'')))=0 THEN RAISE EXCEPTION 'Cheque or MoM reference is required'; END IF;
 IF p_date>current_date THEN RAISE EXCEPTION 'Payment received date cannot be in the future'; END IF;
 INSERT INTO receipts(sale_id,amount,mode,cheque_no,cheque_status,received_on,created_by,purpose,confirmation_status,confirmed_by,confirmed_at,business_snapshot)
 VALUES(p_sale,p_amount,p_mode,p_reference,CASE WHEN p_mode IN ('cheque','mom') THEN 'received' ELSE 'na' END,COALESCE(p_date,current_date),p_actor,p_purpose,CASE WHEN p_mode='cash' THEN 'confirmed' ELSE 'pending' END,CASE WHEN p_mode='cash' THEN p_actor END,CASE WHEN p_mode='cash' THEN now() END,COALESCE((SELECT to_jsonb(b) FROM business_profile b WHERE id),'{}')) RETURNING id INTO v_id;
 IF p_mode='cash' THEN PERFORM fn_allocate_confirmed(v_id); END IF;
 -- Initial booking is snapshotted by the sale transaction, after allocation.
 IF p_purpose<>'booking' THEN
  UPDATE sales SET revision=revision+1 WHERE id=p_sale;
  PERFORM fn_snapshot_sale(p_sale,'Payment #'||v_id||' recorded','payment');
 END IF;
 RETURN v_id;
END $$;

CREATE FUNCTION fn_confirm_payment(p_receipt integer,p_actor integer) RETURNS numeric LANGUAGE plpgsql AS $$
DECLARE r receipts%ROWTYPE;v_advance numeric;
BEGIN
 SELECT * INTO r FROM receipts WHERE id=p_receipt FOR UPDATE;
 IF NOT FOUND OR r.is_reversed OR r.confirmation_status<>'pending' THEN RAISE EXCEPTION 'Only pending payments can be confirmed'; END IF;
 IF NOT EXISTS(SELECT 1 FROM sales WHERE id=r.sale_id AND status IN ('active','completed')) THEN RAISE EXCEPTION 'Sale is cancelled or unavailable'; END IF;
 UPDATE receipts SET confirmation_status='confirmed',confirmed_by=p_actor,confirmed_at=now(),cheque_status=CASE WHEN mode IN ('cheque','mom') THEN 'cleared' ELSE 'na' END WHERE id=p_receipt;
 v_advance:=fn_allocate_confirmed(p_receipt);
 UPDATE sales SET revision=revision+1 WHERE id=r.sale_id;
 PERFORM fn_snapshot_sale(r.sale_id,'Payment #'||r.id||' confirmed','confirmation');
 RETURN v_advance;
END $$;

CREATE FUNCTION fn_reject_payment(p_receipt integer,p_reason text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r receipts%ROWTYPE;
BEGIN
 SELECT * INTO r FROM receipts WHERE id=p_receipt FOR UPDATE;
 IF NOT FOUND OR r.is_reversed OR r.confirmation_status<>'pending' OR length(btrim(COALESCE(p_reason,'')))<3 THEN RAISE EXCEPTION 'A pending payment and rejection reason are required'; END IF;
 UPDATE receipts SET confirmation_status='rejected',rejection_reason=p_reason,cheque_status=CASE WHEN mode IN ('cheque','mom') THEN 'bounced' ELSE 'na' END WHERE id=p_receipt;
 UPDATE sales SET revision=revision+1 WHERE id=r.sale_id;
 PERFORM fn_snapshot_sale(r.sale_id,'Payment #'||r.id||' rejected: '||p_reason,'rejection');
END $$;

CREATE FUNCTION fn_reverse_payment(p_receipt integer,p_reason text,p_bounced boolean DEFAULT false,p_dates jsonb DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r receipts%ROWTYPE;a record;v_restore numeric:=0;
BEGIN
 SELECT * INTO r FROM receipts WHERE id=p_receipt FOR UPDATE;
 IF NOT FOUND OR r.is_reversed OR length(btrim(COALESCE(p_reason,'')))<3 THEN RAISE EXCEPTION 'An unreversed payment and reason are required'; END IF;
 IF p_bounced AND r.mode NOT IN ('cheque','mom') THEN RAISE EXCEPTION 'Only cheque or MoM payments can bounce'; END IF;
 IF r.confirmation_status='pending' THEN PERFORM fn_reject_payment(p_receipt,p_reason);RETURN;END IF;
 IF r.confirmation_status<>'confirmed' THEN RAISE EXCEPTION 'Only confirmed payments can be reversed'; END IF;
 FOR a IN SELECT ra.*,i.kind,i.retired,i.due_date FROM receipt_allocations ra LEFT JOIN installments i ON i.id=ra.installment_id WHERE receipt_id=p_receipt LOOP
  IF a.installment_id IS NULL THEN UPDATE late_fees SET paid=paid-a.amount WHERE id=a.fee_id;
  ELSE
   UPDATE installments SET paid_amount=paid_amount-a.amount WHERE id=a.installment_id;
   IF a.kind='extra' OR a.retired THEN
    INSERT INTO installment_adjustments(installment_id,sale_id,version,old_amount,new_amount,actor_id,reason) SELECT i.id,r.sale_id,s.revision+1,i.amount,i.amount-a.amount,NULLIF(current_setting('app.actor_id',true),'')::int,p_reason FROM installments i JOIN sales s ON s.id=i.sale_id WHERE i.id=a.installment_id;
    UPDATE installments SET amount=amount-a.amount,retired=true WHERE id=a.installment_id;v_restore:=v_restore+a.amount;
   END IF;
  END IF;
 END LOOP;
 IF v_restore>0 THEN PERFORM fn_rebalance_future(r.sale_id,v_restore,p_reason,p_dates); END IF;
 UPDATE receipts SET is_reversed=true,reversal_reason=p_reason,unallocated=0,cheque_status=CASE WHEN p_bounced THEN 'bounced' ELSE cheque_status END WHERE id=p_receipt;
 UPDATE sales SET revision=revision+1 WHERE id=r.sale_id;
 PERFORM fn_refresh_sale(r.sale_id);
 PERFORM fn_snapshot_sale(r.sale_id,'Payment #'||r.id||' reversed: '||p_reason,'reversal');
END $$;

CREATE OR REPLACE PROCEDURE sp_evaluate_promises(p_asof date DEFAULT current_date) LANGUAGE plpgsql AS $$
BEGIN
 UPDATE followups f SET promise_status=CASE WHEN (SELECT COALESCE(sum(r.amount),0) FROM receipts r WHERE r.sale_id=f.sale_id AND NOT r.is_reversed AND r.confirmation_status='confirmed' AND r.received_on>=f.created_at::date)>=f.promise_amount THEN 'kept' ELSE 'broken' END WHERE f.promise_status='open' AND f.promise_date<p_asof;
END $$;

CREATE VIEW v_floor_sales AS
SELECT f.id floor_id,f.name floor,count(sh.id)::int total,
 count(sh.id) FILTER(WHERE EXISTS(SELECT 1 FROM sales s WHERE s.shop_id=sh.id AND s.status IN ('active','completed')))::int sold,
 count(sh.id) FILTER(WHERE EXISTS(SELECT 1 FROM sales s WHERE s.shop_id=sh.id AND s.status='active'))::int booked,
 count(sh.id) FILTER(WHERE EXISTS(SELECT 1 FROM sales s WHERE s.shop_id=sh.id AND s.status='completed'))::int fully_paid,
 count(sh.id) FILTER(WHERE NOT EXISTS(SELECT 1 FROM sales s WHERE s.shop_id=sh.id AND s.status IN ('active','completed')))::int available,
 COALESCE(round(100.0*count(sh.id) FILTER(WHERE EXISTS(SELECT 1 FROM sales s WHERE s.shop_id=sh.id AND s.status IN ('active','completed')))/NULLIF(count(sh.id),0),2),0)::text percentage_sold
FROM floors f LEFT JOIN shops sh ON sh.floor_id=f.id GROUP BY f.id,f.name,f.sort_order ORDER BY f.sort_order,f.id;

DO $$ DECLARE r record; BEGIN
 FOR r IN SELECT p.oid::regprocedure signature FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='app' AND (p.proname LIKE 'fn_%' OR p.proname='sp_evaluate_promises') LOOP
 EXECUTE format('ALTER ROUTINE %s SET search_path=app,pg_catalog',r.signature);
 END LOOP;
 REVOKE ALL ON ALL TABLES IN SCHEMA app FROM PUBLIC;
 REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='aero_runtime') THEN
 GRANT SELECT,INSERT,UPDATE ON ALL TABLES IN SCHEMA app TO aero_runtime;
 REVOKE UPDATE ON sale_versions,installment_adjustments,shop_rate_history FROM aero_runtime;
 GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA app TO aero_runtime;
 GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO aero_runtime;
 GRANT EXECUTE ON ALL PROCEDURES IN SCHEMA app TO aero_runtime;
 REVOKE EXECUTE ON FUNCTION fn_create_sale(int,int,int,numeric,boolean,numeric,int,date,int,numeric,date,integer),fn_record_receipt(int,numeric,text,text,date,int),fn_clear_cheque(int),fn_allocate_receipt(int),fn_reverse_receipt(int,text,boolean) FROM aero_runtime;
 END IF;
END $$;
