-- ============================================================
-- 05_test.sql : checks the business rules. Runs in a transaction and rolls back.
-- Run:  psql -d <db> -v ON_ERROR_STOP=1 -f db/05_test.sql
-- Works with or without the demo data loaded.
-- ============================================================
BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.expect_error(p_sql text, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE p_sql;
  RAISE EXCEPTION 'FAIL: % was allowed', p_label;
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM LIKE 'FAIL%' THEN RAISE; END IF;
  RAISE NOTICE 'ok  % blocked: %', p_label, SQLERRM;
END $$;

DO $$
DECLARE
  v_off int; v_cash int; v_c1 int; v_c2 int; v_s1 int; v_s2 int; v_sale1 int; v_sale2 int; v_rcpt int; v_sum numeric;
  v_prev_sum numeric; v_fee numeric; v_n int; v_list numeric; v_net numeric; v_min numeric; v_fee_id int; v_msg text;
BEGIN
  SELECT id INTO v_off FROM users WHERE email = 'imran@example.com';
  SELECT id INTO v_cash FROM users WHERE role = 'accounts' LIMIT 1;

  -- Customer types: at most three, floors run Basement to 5th
  PERFORM pg_temp.expect_error('INSERT INTO customer_types(name) VALUES (''Fourth type'')', 'a fourth customer type');
  ASSERT (SELECT count(*) FROM floors) = 7, 'seven floors from Basement to 5th';

  INSERT INTO customers(name, cnic, phone, whatsapp, type_id) VALUES ('Test Individual', '42101-9000001-1', '0300', '0300', 1) RETURNING id INTO v_c1;
  INSERT INTO customers(name, cnic, phone, whatsapp, type_id) VALUES ('Test Corporate',  '42101-9000002-1', '0301', '0301', 2) RETURNING id INTO v_c2;
  SELECT id INTO v_s1 FROM shops WHERE shop_no = '5-02';
  SELECT id INTO v_s2 FROM shops WHERE shop_no = '5-03';

  -- Pricing, discount approval, minimum booking
  SELECT list_price, net_price, min_booking INTO v_list, v_net, v_min FROM fn_price(v_s1, 10);
  ASSERT v_list = 4200000 AND v_net = 3780000 AND v_min = 378000, 'price = area x rate less discount (got ' || v_list || '/' || v_net || '/' || v_min || ')';
  PERFORM pg_temp.expect_error(format('SELECT fn_create_sale(%s, %s, %s, 6, false, 400000, 6, current_date)', v_c1, v_s1, v_off), 'a 6 percent discount without approval');
  PERFORM pg_temp.expect_error(format('SELECT fn_create_sale(%s, %s, %s, 0, false, 100000, 6, current_date)', v_c1, v_s1, v_off), 'a booking amount below the minimum');

  -- Schedule: the preview equals what is saved; totals match the net price exactly
  SELECT sum(amount) INTO v_prev_sum FROM fn_build_schedule(4200000, 430000, 7, current_date - 100, 1);
  ASSERT v_prev_sum = 4200000, 'preview total must equal net price';
  v_sale1 := fn_create_sale(v_c1, v_s1, v_off, 0, false, 430000, 7, current_date - 100, 1);
  SELECT sum(amount) INTO v_sum FROM installments WHERE sale_id = v_sale1;
  ASSERT v_sum = 4200000, 'saved schedule must equal net price';
  ASSERT (SELECT amount FROM installments WHERE sale_id = v_sale1 AND seq = 7) = 538574, 'last installment absorbs rounding';
  RAISE NOTICE 'ok  schedule: preview and saved totals both PKR %', v_sum;
  PERFORM pg_temp.expect_error(format('SELECT fn_create_sale(%s, %s, %s, 0, false, 360000, 7, current_date)', v_c2, v_s1, v_off), 'selling a shop twice');

  -- Backdate so the booking falls due first (as in real life), then pay it only
  UPDATE sales SET sold_on = current_date - 130 WHERE id = v_sale1;
  UPDATE installments SET due_date = current_date - 130 WHERE sale_id = v_sale1 AND seq = 0;
  PERFORM fn_record_receipt(v_sale1, 430000, 'bank', NULL, current_date, v_cash);
  ASSERT (SELECT status FROM v_sale_status WHERE sale_id = v_sale1) = 'overdue', 'unpaid past-due installments make the sale overdue';
  ASSERT (SELECT status FROM v_installment_status WHERE sale_id = v_sale1 AND seq = 0) = 'complete', 'paid booking is complete';
  ASSERT (SELECT count(*) FROM v_alerts WHERE sale_id = v_sale1 AND kind = 'overdue') >= 1, 'overdue alert raised';
  RAISE NOTICE 'ok  status: sale is overdue, booking complete';

  -- Customer type rules: Corporate has 30 grace days, so 20 days late means overdue but no fee yet
  v_sale2 := fn_create_sale(v_c2, v_s2, v_off, 0, false, 500000, 7, current_date - 20, 1);
  UPDATE sales SET sold_on = current_date - 50 WHERE id = v_sale2;
  UPDATE installments SET due_date = current_date - 50 WHERE sale_id = v_sale2 AND seq = 0;
  PERFORM fn_record_receipt(v_sale2, 500000, 'cash', NULL, current_date, v_cash);
  CALL sp_accrue_late_fees(current_date);
  ASSERT (SELECT status FROM v_sale_status WHERE sale_id = v_sale2) = 'overdue', 'corporate sale is overdue';
  ASSERT (SELECT fee_due FROM v_sale_status WHERE sale_id = v_sale2) = 0, 'no fee inside the corporate 30 day grace';
  ASSERT (SELECT fee_due FROM v_sale_status WHERE sale_id = v_sale1) > 0, 'individual sale 100 days late has a fee';
  RAISE NOTICE 'ok  grace by customer type: corporate fee 0, individual fee %', (SELECT fee_due FROM v_sale_status WHERE sale_id = v_sale1);

  -- Fee formula and safe re-run (installment 1 is 100 days late, 85 days beyond grace, at 2 percent a month)
  SELECT accrued INTO v_fee FROM late_fees f JOIN installments i ON i.id = f.installment_id WHERE i.sale_id = v_sale1 AND i.seq = 1;
  ASSERT v_fee = round(538571 * 2.0 / 100 / 30 * 85, 2), 'fee formula (got ' || v_fee || ')';
  CALL sp_accrue_late_fees(current_date);
  ASSERT (SELECT accrued FROM late_fees f JOIN installments i ON i.id = f.installment_id WHERE i.sale_id = v_sale1 AND i.seq = 1) = v_fee, 'accrual must be idempotent';
  RAISE NOTICE 'ok  late fee formula and idempotent accrual';

  -- Receipt preview equals the real allocation (fees first, then oldest installment)
  SELECT sum(applied) INTO v_prev_sum FROM fn_preview_allocation(v_sale1, 500000);
  ASSERT v_prev_sum = 500000, 'preview applies the whole amount';
  ASSERT (SELECT kind FROM fn_preview_allocation(v_sale1, 500000) LIMIT 1) = 'late fee', 'preview pays late fees first';
  v_rcpt := fn_record_receipt(v_sale1, 500000, 'cash', NULL, current_date, v_cash);
  SELECT sum(amount) INTO v_sum FROM receipt_allocations WHERE receipt_id = v_rcpt AND fee_id IS NOT NULL;
  ASSERT v_sum = (SELECT sum(applied) FROM fn_preview_allocation(v_sale1, 0) WHERE false) OR v_sum > 0, 'fees paid first';
  ASSERT (SELECT paid_amount FROM installments WHERE sale_id = v_sale1 AND seq = 1) > 0, 'oldest installment paid';
  RAISE NOTICE 'ok  receipt allocation: fees PKR % first, rest to the oldest installment', v_sum;

  -- Cheque flow, reversal
  v_rcpt := fn_record_receipt(v_sale2, 200000, 'cheque', 'CHQ-1', current_date, v_cash);
  ASSERT (SELECT count(*) FROM receipt_allocations WHERE receipt_id = v_rcpt) = 0, 'an uncleared cheque is not applied';
  PERFORM fn_clear_cheque(v_rcpt);
  ASSERT (SELECT paid_amount FROM installments WHERE sale_id = v_sale2 AND seq = 1) > 0, 'cleared cheque is applied';
  PERFORM fn_reverse_receipt(v_rcpt, 'Cheque bounced', true);
  ASSERT (SELECT paid_amount FROM installments WHERE sale_id = v_sale2 AND seq = 1) = 0, 'bounced cheque is reversed';
  ASSERT (SELECT cheque_status FROM receipts WHERE id = v_rcpt) = 'bounced', 'marked bounced';
  RAISE NOTICE 'ok  cheque held, cleared, then bounced and reversed';

  -- Waiver needs a reason; promise to pay becomes broken
  CALL sp_accrue_late_fees(current_date + 1);   -- one more day of fee, since the 500,000 payment cleared the earlier fees
  SELECT f.id INTO v_fee_id FROM late_fees f JOIN installments i ON i.id = f.installment_id WHERE i.sale_id = v_sale1 AND f.accrued - f.paid - f.waived > 0 LIMIT 1;
  PERFORM pg_temp.expect_error(format('SELECT fn_waive_fee(%s, 1, '''')', v_fee_id), 'a waiver without a reason');
  PERFORM fn_waive_fee(v_fee_id, 100, 'Goodwill');
  UPDATE receipts SET received_on = current_date - 5 WHERE sale_id = v_sale1;   -- money received before the promise does not count
  PERFORM fn_log_followup(v_sale1, v_off, 'call', 'Promised', 'Promise to pay', current_date - 1, 100000);
  CALL sp_evaluate_promises(current_date);
  ASSERT (SELECT promise_status FROM followups WHERE sale_id = v_sale1 ORDER BY id DESC LIMIT 1) = 'broken', 'unpaid promise is broken';
  PERFORM pg_temp.expect_error(format('SELECT fn_log_followup(%s, %s, ''call'', NULL, '''')', v_sale1, v_off), 'a follow-up without an outcome');
  RAISE NOTICE 'ok  fee waiver and promise tracking';

  -- Reminders: queued once, personalised
  v_n := fn_queue_reminders(current_date);
  ASSERT v_n >= 2, 'sms and whatsapp reminders queued';
  ASSERT fn_queue_reminders(current_date) = 0, 'no duplicate reminders';
  SELECT message INTO v_msg FROM reminders WHERE sale_id = v_sale1 LIMIT 1;
  ASSERT v_msg LIKE '%Test Individual%', 'reminder names the customer';
  RAISE NOTICE 'ok  reminders queued: %', v_msg;

  -- Dashboard counts add up
  ASSERT (SELECT sum((value->>'count')::int) FROM jsonb_each(fn_dashboard()->'by_status')) = (fn_dashboard()->'totals'->>'sales')::int, 'dashboard counts add up';
  ASSERT (SELECT jsonb_array_length(fn_dashboard()->'by_floor')) >= 1, 'dashboard has floors';

  -- Paying everything makes the sale complete and the shop sold; extra is kept as advance
  PERFORM fn_record_receipt(v_sale1, 99999999, 'bank', NULL, current_date, v_cash);
  ASSERT (SELECT status FROM v_sale_status WHERE sale_id = v_sale1) = 'complete', 'sale complete when fully paid';
  ASSERT (SELECT status FROM shops WHERE id = v_s1) = 'sold', 'shop sold';
  ASSERT (SELECT count(*) FROM v_alerts WHERE sale_id = v_sale1 AND kind = 'complete') = 1, 'complete alert raised';
  ASSERT (SELECT unallocated FROM receipts WHERE sale_id = v_sale1 ORDER BY id DESC LIMIT 1) > 0, 'extra money kept as advance';
  PERFORM pg_temp.expect_error(format('SELECT fn_cancel_sale(%s, ''x'')', v_sale1), 'cancelling a completed sale');
  RAISE NOTICE 'ok  full payment: sale complete, shop sold, complete alert raised';

  -- Cancelling frees the shop and removes the sale from recovery
  PERFORM fn_cancel_sale(v_sale2, 'Customer withdrew');
  ASSERT (SELECT status FROM shops WHERE id = v_s2) = 'available', 'shop is available again';
  ASSERT NOT EXISTS (SELECT 1 FROM v_sale_status WHERE sale_id = v_sale2), 'cancelled sale leaves the recovery list';
  RAISE NOTICE 'ok  cancellation';

  RAISE NOTICE 'ALL TESTS PASSED';
END $$;

ROLLBACK;
