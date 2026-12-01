-- Controlled historical test-data import. Run only through populate-test-sales.mjs.
-- Existing records are protected; no triggers, policies or financial routines change.
SET LOCAL search_path=app,pg_catalog;
SET LOCAL timezone='Asia/Karachi';
CREATE TEMP TABLE seed_existing(table_name text,row_data jsonb) ON COMMIT DROP;
CREATE TEMP TABLE seed_customers(slot integer PRIMARY KEY,id integer) ON COMMIT DROP;
CREATE TEMP TABLE seed_shops(slot integer PRIMARY KEY,id integer,floor text) ON COMMIT DROP;
CREATE TEMP TABLE seed_sales(slot integer PRIMARY KEY,id integer,customer_id integer,shop_id integer,
 scenario text,cadence text,booking_date date) ON COMMIT DROP;
CREATE TEMP TABLE seed_balances ON COMMIT DROP AS SELECT * FROM v_sale_status;
DO $$
DECLARE entry record;
BEGIN
 IF EXISTS(SELECT 1 FROM audit_log WHERE action='TEST_SEED' AND row_id='AG50-20261201')
 OR EXISTS(SELECT 1 FROM customers WHERE name LIKE 'TEST - % [AG50-%]') THEN
  RAISE EXCEPTION 'AG50 dataset already exists; refusing a duplicate seed';
 END IF;
 FOR entry IN SELECT table_name FROM information_schema.tables WHERE table_schema='app' AND table_type='BASE TABLE' LOOP
  EXECUTE format('INSERT INTO seed_existing SELECT %L,to_jsonb(t) FROM app.%I t',entry.table_name,entry.table_name);
 END LOOP;
 INSERT INTO seed_shops
 WITH targets(floor,wanted) AS(VALUES('Basement',18),('Lower Ground',8),('Ground',16),('Upper Ground',8)),
 ranked AS(SELECT s.id,f.name floor,f.sort_order,t.wanted,row_number() OVER(PARTITION BY f.id ORDER BY s.shop_no,s.id) rn
 FROM shops s JOIN floors f ON f.id=s.floor_id JOIN targets t ON t.floor=f.name
 WHERE s.status='available' AND s.rate_per_sqft>0 AND NOT EXISTS(SELECT 1 FROM sales x WHERE x.shop_id=s.id AND x.status IN('active','completed')))
 SELECT row_number() OVER(ORDER BY rn,sort_order,id),id,floor FROM ranked WHERE rn<=wanted;
 IF (SELECT count(*) FROM seed_shops)<>50 THEN RAISE EXCEPTION 'Not enough available shops for the agreed floor distribution'; END IF;
 FOR entry IN SELECT floor,count(*) n FROM seed_shops GROUP BY floor LOOP
  IF entry.n<>(CASE entry.floor WHEN 'Basement' THEN 18 WHEN 'Lower Ground' THEN 8 WHEN 'Ground' THEN 16 WHEN 'Upper Ground' THEN 8 END) THEN
   RAISE EXCEPTION 'Incorrect floor distribution';
  END IF;
 END LOOP;
END $$;

DO $$
#variable_conflict use_column
DECLARE n integer;c integer;s integer;sh integer;officer integer;accounts integer;administrator integer;
 imran integer;farah integer;type integer;pr record;plan jsonb;booking numeric;discount numeric;
 booking_date date;months integer;cadence text;scenario text;mode text;r integer;amount numeric;fee integer;
 followup integer;inst integer;target_date date;revision_plan jsonb;customer_name text;
 names text[]:=ARRAY['Ahsan Khan','Hina Siddiqui','Bilal Ahmed','Sana Malik','Usman Ali','Ayesha Raza','Faisal Iqbal','Nadia Hassan','Hamza Sheikh','Mariam Shah','Salman Tariq','Rabia Noor','Danish Abbas','Fatima Aslam','Waqas Saeed','Zainab Mir','Asad Jamal','Mahnoor Akhtar','Adnan Farooq','Sadia Qureshi','Kashif Arif','Iqra Saleem','Shahzad Yousuf','Alina Javed','Noman Khalid','Huma Aziz','Talha Anwar','Saba Munir','Rashid Bashir','Amna Haroon','Saad Nadeem','Rida Nasir','Irfan Ashraf','Laiba Zafar','Zeeshan Haider','Komal Rauf','Omar Shafiq','Mehwish Akram','Haris Nawaz','Bushra Latif'];
BEGIN
 SELECT id INTO imran FROM users WHERE name='Imran' AND role='officer' AND active AND auth_user_id IS NOT NULL;
 SELECT id INTO farah FROM users WHERE name='Farah' AND role='officer' AND active AND auth_user_id IS NOT NULL;
 SELECT id INTO accounts FROM users WHERE role='accounts' AND active AND auth_user_id IS NOT NULL ORDER BY id LIMIT 1;
 SELECT id INTO administrator FROM users WHERE role='admin' AND active AND auth_user_id IS NOT NULL ORDER BY id DESC LIMIT 1;
 IF imran IS NULL OR farah IS NULL OR accounts IS NULL OR administrator IS NULL THEN RAISE EXCEPTION 'Expected linked test staff accounts are missing'; END IF;
 FOR n IN 1..40 LOOP
  officer:=CASE WHEN n%2=1 THEN imran ELSE farah END;
  SELECT id INTO type FROM customer_types WHERE name=CASE WHEN n%5=0 THEN 'Tanant' WHEN n%5 IN(1,2) THEN 'New Customer' ELSE 'Old Customer' END;
  IF type IS NULL THEN RAISE EXCEPTION 'Expected customer type missing'; END IF;
  PERFORM set_config('app.actor_id',officer::text,true);
  customer_name:='TEST - '||names[n]||' [AG50-'||lpad(n::text,2,'0')||']';
  INSERT INTO customers(name,type_id,opt_out,created_by,address)
   VALUES(customer_name,type,true,officer,'Fictional test customer; no contact or delivery destination') RETURNING id INTO c;
  INSERT INTO seed_customers VALUES(n,c);
 END LOOP;
 FOR n IN 1..50 LOOP
  SELECT id INTO c FROM seed_customers WHERE slot=CASE WHEN n<=40 THEN n ELSE n-40 END;
  SELECT id INTO sh FROM seed_shops WHERE slot=n;
  officer:=CASE WHEN n%2=1 THEN imran ELSE farah END;
  scenario:=CASE WHEN n<=15 THEN 'current' WHEN n<=30 THEN 'overdue_partial' WHEN n<=38 THEN 'fully_paid' WHEN n<=45 THEN 'pending_booking' ELSE 'cancelled' END;
  cadence:=CASE WHEN (n-1)%25<15 THEN 'none' WHEN (n-1)%25<21 THEN 'quarterly' ELSE 'semiannual' END;
  months:=(ARRAY[6,12,18,24])[1+(n-1)%4];
  booking_date:=CASE WHEN scenario='current' THEN (date_trunc('month',current_date)-interval '1 month')::date+2+n
   WHEN scenario='overdue_partial' THEN (date_trunc('month',current_date)-make_interval(months=>2+(n-16)%5))::date+2+(n*3)%24
   WHEN scenario='pending_booking' THEN current_date-(n-39)*3
   ELSE (date_trunc('month',current_date)-make_interval(months=>1+(n-31+12)%6))::date+2+(n*3)%24 END;
  discount:=CASE WHEN n%5=0 THEN NULL WHEN n%9=0 THEN 12.5 WHEN n%7=0 THEN 5 ELSE 10 END;
  SELECT * INTO pr FROM fn_sale_price(c,sh,NULL,discount);
  booking:=CASE WHEN n IN(31,32) THEN pr.net_price ELSE round(pr.net_price*(ARRAY[5,10,15,20,30])[1+(n-1)%5]/100,2) END;
  plan:=fn_simple_plan(pr.net_price-booking,booking,months,cadence,booking_date);
  mode:=(ARRAY['cash','bank','cheque','mom'])[1+(n-1)%4];
  IF scenario IN('pending_booking','cancelled') THEN mode:=(ARRAY['bank','cheque','mom'])[1+(n-39+12)%3]; END IF;
  PERFORM set_config('app.actor_id',officer::text,true);
  -- Historical seed only: supply sold_on and the booking date before initial snapshot.
  -- Pricing, recurring dates, amounts and all allocations still use production routines.
  INSERT INTO sales(customer_id,shop_id,officer_id,list_price,discount_pct,net_price,discount_policy_id,sold_on)
   VALUES(c,sh,officer,pr.list_price,pr.discount_pct,pr.net_price,pr.policy_id,booking_date) RETURNING id INTO s;
  INSERT INTO installments(sale_id,seq,kind,due_date,amount)
   SELECT s,x.seq,x.kind,CASE WHEN x.kind='booking' THEN booking_date ELSE x.due_date END,x.amount FROM fn_flexible_schedule(pr.net_price,plan) x;
  UPDATE shops SET status='booked' WHERE id=sh;
  r:=fn_receive_payment(s,booking,mode,'TEST-AG50-BOOK-'||n,booking_date,officer,'booking');
  PERFORM fn_snapshot_sale(s,'TEST AG50: historical initial booking; business dates are fictional, audit time is actual seed time','test_seed_initial',plan);
  INSERT INTO seed_sales VALUES(n,s,c,sh,scenario,cadence,booking_date);
  PERFORM set_config('app.actor_id',accounts::text,true);
  IF mode<>'cash' AND scenario NOT IN('pending_booking','cancelled') THEN PERFORM fn_confirm_payment(r,accounts); END IF;
  IF scenario='overdue_partial' THEN
   SELECT round(amount/2,2) INTO amount FROM installments WHERE sale_id=s AND seq=1;
   PERFORM fn_receive_payment(s,amount,'cash','TEST-AG50-PART-'||n,booking_date+20,accounts,'ordinary');
   -- Seed-only scoped accrual: same formula as sp_accrue_late_fees, never touches real sales.
   INSERT INTO late_fees(installment_id,accrued,accrued_through)
    SELECT i.id,round((i.amount-i.paid_amount)*fn_sale_fee_rate(s)/100/30*(current_date-i.due_date-fn_sale_grace(s)),2),current_date
    FROM installments i WHERE i.sale_id=s AND i.amount>i.paid_amount AND i.due_date+fn_sale_grace(s)<current_date;
   IF n=21 THEN PERFORM fn_receive_payment(s,5000,'cash','TEST-AG50-FEES',current_date,accounts,'ordinary'); END IF;
   IF n IN(16,17,18) THEN
    mode:=CASE WHEN n=16 THEN 'bank' WHEN n=17 THEN 'cheque' ELSE 'mom' END;
    r:=fn_receive_payment(s,10000,mode,'TEST-AG50-REVIEW-'||n,current_date,accounts,'ordinary');
    IF n=16 THEN PERFORM fn_reject_payment(r,'TEST: rejected bank payment example');
    ELSE
     PERFORM fn_confirm_payment(r,accounts);
     PERFORM set_config('app.actor_id',administrator::text,true);
     PERFORM fn_reverse_payment(r,'TEST: confirmed payment bounce/reversal example',n=17);
    END IF;
   END IF;
   IF n=22 THEN
    SELECT f.id INTO fee FROM late_fees f JOIN installments i ON i.id=f.installment_id WHERE i.sale_id=s AND f.accrued>f.paid+f.waived ORDER BY f.id LIMIT 1;
    IF fee IS NOT NULL THEN
     PERFORM set_config('app.actor_id',administrator::text,true);
     PERFORM fn_waive_fee(fee,(SELECT round((accrued-paid-waived)/4,2) FROM late_fees WHERE id=fee),'TEST: partial fee waiver example');
    END IF;
   END IF;
  ELSIF scenario='fully_paid' AND n NOT IN(31,32) THEN
   SELECT round(sum(amount-paid_amount)/2,2) INTO amount FROM installments WHERE sale_id=s;
   PERFORM fn_receive_payment(s,amount,'cash','TEST-AG50-STAGE1-'||n,least(booking_date+15,current_date-10),accounts,'ordinary');
   SELECT sum(amount-paid_amount) INTO amount FROM installments WHERE sale_id=s;
   r:=fn_receive_payment(s,amount,'bank','TEST-AG50-FINAL-'||n,current_date-5,accounts,'ordinary');
   PERFORM fn_confirm_payment(r,accounts);
  ELSIF scenario='cancelled' THEN
   PERFORM fn_reject_payment(r,'TEST: booking rejected before cancellation; no confirmed funds to refund');
   PERFORM set_config('app.actor_id',administrator::text,true);
   PERFORM fn_cancel_sale(s,'TEST: cancelled booking for role and history testing');
  ELSIF scenario='current' THEN
   IF n IN(2,5) THEN PERFORM fn_receive_payment(s,round(pr.net_price/50,2),'cash','TEST-AG50-EXTRA-'||n,current_date,accounts,'extra'); END IF;
   IF n IN(3,8) THEN
    PERFORM set_config('app.actor_id',administrator::text,true);
    discount:=CASE WHEN n=3 THEN 12.5 ELSE 8 END;
    revision_plan:=fn_simple_revision_plan(s,discount,'{"mode":"keep"}'::jsonb);
    PERFORM fn_apply_revision(s,(SELECT revision FROM sales WHERE id=s),pr.list_price,discount,revision_plan,false,'TEST: revised discount, preserved future dates');
   END IF;
  END IF;
  IF scenario NOT IN('fully_paid','cancelled') AND n%2=0 THEN
   PERFORM set_config('app.actor_id',officer::text,true);
   followup:=fn_log_followup(s,officer,CASE WHEN n%4=0 THEN 'visit' ELSE 'call' END,
    'TEST: fictional recovery conversation; no customer contacted','TEST: customer requested payment reminder',current_date+2+n%10,25000+n*1000);
  END IF;
  IF scenario IN('current','overdue_partial','pending_booking') AND n%3=0 THEN
   SELECT id INTO inst FROM installments WHERE sale_id=s AND amount>paid_amount ORDER BY due_date,seq LIMIT 1;
   IF inst IS NOT NULL THEN
    INSERT INTO reminders(sale_id,installment_id,channel,reminder_date,message,status)
     VALUES(s,inst,CASE WHEN n%2=0 THEN 'whatsapp' ELSE 'sms' END,current_date,
      'TEST DEMO ONLY: fictional installment reminder. No message sent.','simulated');
   END IF;
  END IF;
 END LOOP;
END $$;

DO $$
DECLARE t record;changed boolean;counts jsonb;manifest jsonb;
BEGIN
 FOR t IN SELECT DISTINCT table_name FROM seed_existing LOOP
  IF t.table_name='shops' THEN
   EXECUTE 'SELECT EXISTS(SELECT row_data-''status'' FROM seed_existing WHERE table_name=''shops'' EXCEPT SELECT to_jsonb(x)-''status'' FROM app.shops x)' INTO changed;
  ELSE
   EXECUTE format('SELECT EXISTS(SELECT row_data FROM seed_existing WHERE table_name=%L EXCEPT SELECT to_jsonb(x) FROM app.%I x)',t.table_name,t.table_name) INTO changed;
  END IF;
  IF changed THEN RAISE EXCEPTION 'Existing records changed in %',t.table_name; END IF;
 END LOOP;
 IF EXISTS(SELECT 1 FROM seed_existing b JOIN shops s ON b.row_data->>'id'=s.id::text WHERE b.table_name='shops' AND NOT EXISTS(SELECT 1 FROM seed_shops x WHERE x.id=s.id) AND b.row_data->>'status'<>s.status) THEN
  RAISE EXCEPTION 'Unselected shop availability changed'; END IF;
 IF EXISTS(SELECT * FROM seed_balances EXCEPT SELECT * FROM v_sale_status) THEN RAISE EXCEPTION 'Existing sale balances changed'; END IF;
 IF (SELECT count(*) FROM seed_sales)<>50 OR (SELECT count(*) FROM seed_customers)<>40 THEN RAISE EXCEPTION 'Incorrect seed size'; END IF;
 IF EXISTS(SELECT 1 FROM installments i JOIN seed_sales s ON s.id=i.sale_id GROUP BY i.sale_id HAVING sum(i.amount)<>(SELECT net_price FROM sales WHERE id=i.sale_id)) THEN RAISE EXCEPTION 'Schedule does not reconcile'; END IF;
 IF EXISTS(SELECT 1 FROM installments i JOIN seed_sales s ON s.id=i.sale_id WHERE i.paid_amount<>COALESCE((SELECT sum(a.amount) FROM receipt_allocations a JOIN receipts r ON r.id=a.receipt_id WHERE a.installment_id=i.id AND NOT r.is_reversed AND r.confirmation_status='confirmed'),0)) THEN RAISE EXCEPTION 'Principal allocation mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM late_fees f JOIN installments i ON i.id=f.installment_id JOIN seed_sales s ON s.id=i.sale_id WHERE f.paid<>COALESCE((SELECT sum(a.amount) FROM receipt_allocations a JOIN receipts r ON r.id=a.receipt_id WHERE a.fee_id=f.id AND NOT r.is_reversed AND r.confirmation_status='confirmed'),0)) THEN RAISE EXCEPTION 'Fee allocation mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM receipts r JOIN seed_sales s ON s.id=r.sale_id WHERE (r.confirmation_status='confirmed' AND NOT r.is_reversed AND r.amount<>r.unallocated+COALESCE((SELECT sum(amount) FROM receipt_allocations a WHERE a.receipt_id=r.id),0)) OR (r.confirmation_status<>'confirmed' AND EXISTS(SELECT 1 FROM receipt_allocations a WHERE a.receipt_id=r.id))) THEN RAISE EXCEPTION 'Receipt does not reconcile'; END IF;
 IF EXISTS(SELECT 1 FROM seed_sales x JOIN sales s ON s.id=x.id WHERE (x.scenario='fully_paid' AND s.status<>'completed') OR (x.scenario='cancelled' AND s.status<>'cancelled') OR (x.scenario NOT IN('fully_paid','cancelled') AND s.status<>'active')) THEN RAISE EXCEPTION 'Incorrect sale lifecycle'; END IF;
 IF EXISTS(SELECT 1 FROM seed_sales x JOIN v_sale_status s ON s.sale_id=x.id WHERE (x.scenario='current' AND s.status<>'pending') OR (x.scenario='overdue_partial' AND s.status<>'overdue')) THEN RAISE EXCEPTION 'Incorrect recovery status'; END IF;
 IF EXISTS(SELECT 1 FROM seed_sales x JOIN sales s ON s.id=x.id JOIN customers c ON c.id=s.customer_id JOIN tenant_discount_policy_types policy_type ON policy_type.type_id=c.type_id LEFT JOIN tenant_floor_discounts d ON d.id=s.discount_policy_id WHERE d.id IS NULL OR d.discount_pct<>s.discount_pct) THEN RAISE EXCEPTION 'Tenant policy mismatch'; END IF;
 IF EXISTS(SELECT 1 FROM seed_customers x JOIN customers c ON c.id=x.id WHERE NOT c.opt_out OR c.email IS NOT NULL OR c.phone IS NOT NULL OR c.whatsapp IS NOT NULL OR c.cnic IS NOT NULL) THEN RAISE EXCEPTION 'Test customers must have no real contact destinations'; END IF;
 SELECT jsonb_object_agg(scenario,n) INTO counts FROM(SELECT scenario,count(*) n FROM seed_sales GROUP BY scenario) x;
 manifest:=jsonb_build_object('batch','AG50-20261201','created_at',now(),'sales',(SELECT jsonb_agg(to_jsonb(x) ORDER BY slot) FROM seed_sales x),
  'customers',(SELECT jsonb_agg(to_jsonb(x) ORDER BY slot) FROM seed_customers x),'scenarios',counts,
  'original_records_preserved',true,'outbound_messages_sent',0,'historical_dates','Fictional business dates; audit timestamps reflect actual seed execution');
 PERFORM set_config('app.actor_id',(SELECT id::text FROM users WHERE role='admin' AND active AND auth_user_id IS NOT NULL ORDER BY id DESC LIMIT 1),true);
 INSERT INTO audit_log(table_name,row_id,action,new_data,actor_user_id)
  VALUES('test_dataset','AG50-20261201','TEST_SEED',manifest,current_setting('app.actor_id')::int);
END $$;
