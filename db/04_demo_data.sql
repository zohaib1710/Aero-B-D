-- ============================================================
-- 04_demo_data.sql (OPTIONAL) : 14 customers with a mix of complete, pending
-- and overdue sales so the dashboard has something to show.
-- Dates are relative to today, so it works whenever you load it.
-- ============================================================
DO $$
DECLARE r record; v_sale int; v_net numeric; v_book numeric; v_officer int; v_cust int; v_shop int; v_cashier int;
BEGIN
  SELECT id INTO v_cashier FROM users WHERE role = 'accounts' LIMIT 1;
  FOR r IN SELECT * FROM (VALUES
    -- name, cnic, phone, type, shop, officer, discount, installments, first due (days from today), percent paid
    ('Ahmed Traders',     '42101-1000001-1', '0300-1000001', 1, 'B-01', 'imran@example.com', 0, 12, -150, 100),
    ('Bilal Electronics', '42101-1000002-1', '0300-1000002', 2, 'G-01', 'farah@example.com', 3, 12, -200, 100),
    ('City Mobiles',      '42101-1000003-1', '0300-1000003', 1, '1-01', 'imran@example.com', 0, 10, -120, 100),
    ('Delta Fashions',    '42101-1000004-1', '0300-1000004', 3, 'G-02', 'farah@example.com', 0, 12, 5,    10),
    ('Elite Footwear',    '42101-1000005-1', '0300-1000005', 1, '1-02', 'imran@example.com', 2, 12, 12,   10),
    ('Faisal Bakers',     '42101-1000006-1', '0300-1000006', 2, '2-01', 'farah@example.com', 0, 18, 20,   10),
    ('Green Pharmacy',    '42101-1000007-1', '0300-1000007', 1, '3-01', 'imran@example.com', 0, 12, 25,   10),
    ('Habib Jewellers',   '42101-1000008-1', '0300-1000008', 3, 'G-03', 'farah@example.com', 4, 24, 30,   10),
    ('Iqbal Stationers',  '42101-1000009-1', '0300-1000009', 1, 'B-02', 'imran@example.com', 0, 12, -10,  10),
    ('Javed Hardware',    '42101-1000010-1', '0300-1000010', 2, '2-02', 'farah@example.com', 0, 12, -25,  10),
    ('Kamran Opticals',   '42101-1000011-1', '0300-1000011', 1, '3-02', 'imran@example.com', 0, 12, -50,  17.5),
    ('Lahori Sweets',     '42101-1000012-1', '0300-1000012', 3, '4-01', 'farah@example.com', 0, 12, -80,  18),
    ('Mehran Garments',   '42101-1000013-1', '0300-1000013', 2, '5-01', 'imran@example.com', 0, 12, -110, 30),
    ('Noor Books',        '42101-1000014-1', '0300-1000014', 1, '4-02', 'farah@example.com', 0, 12, -140, 15)
  ) AS t(name, cnic, phone, tidx, shop_no, officer_email, disc, n, due_off, pay_pct)
  LOOP
    INSERT INTO customers(name, cnic, phone, whatsapp, type_id) VALUES (r.name, r.cnic, r.phone, r.phone, r.tidx) RETURNING id INTO v_cust;
    SELECT id INTO v_shop FROM shops WHERE shop_no = r.shop_no;
    SELECT id INTO v_officer FROM users WHERE email = r.officer_email;
    SELECT net_price, min_booking INTO v_net, v_book FROM fn_price(v_shop, r.disc);
    v_sale := fn_create_sale(v_cust, v_shop, v_officer, r.disc, true, v_book, r.n, current_date + r.due_off, 1);
    -- backdate the sale so the booking amount falls due before the first installment, as in real life
    UPDATE sales SET sold_on = current_date + least(r.due_off, 0) - 30 WHERE id = v_sale;
    UPDATE installments SET due_date = current_date + least(r.due_off, 0) - 30 WHERE sale_id = v_sale AND seq = 0;
    PERFORM fn_record_receipt(v_sale, greatest(v_book, round(v_net * r.pay_pct / 100, 0)), 'bank', NULL, current_date, v_cashier);
  END LOOP;
  CALL sp_nightly_job();
END $$;
