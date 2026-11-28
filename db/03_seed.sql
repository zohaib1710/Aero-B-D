-- ============================================================
-- 03_seed.sql : settings, sample users, floors, customer types, shops
-- CHANGE THE DEFAULT PASSWORDS AND SAMPLE VALUES BEFORE REAL USE.
-- ============================================================
INSERT INTO settings(key, value, note) VALUES
 ('grace_days',                   '15', 'Default days after the due date with no late fee (a customer type can override)'),
 ('late_fee_rate_pct_month',      '2',  'SAMPLE default: percent per month on the unpaid amount (a customer type can override)'),
 ('min_booking_pct',              '10', 'Minimum booking amount as percent of net price'),
 ('max_discount_pct_no_approval', '5',  'Discounts above this need manager approval'),
 ('reminder_days_before_due',     '3',  'First reminder is sent this many days before the due date'),
 ('alert_days_before_due',        '7',  'Pending alert shows installments due within this many days'),
 ('complete_alert_days',          '30', 'Complete alert shows sales fully paid within this many days');

INSERT INTO users(name, email, password_hash, role) VALUES
 ('System Admin',   'admin@example.com',    crypt('admin123',    gen_salt('bf')), 'admin'),
 ('Sara Manager',   'manager@example.com',  crypt('manager123',  gen_salt('bf')), 'manager'),
 ('Adeel Accounts', 'accounts@example.com', crypt('accounts123', gen_salt('bf')), 'accounts'),
 ('Imran',          'imran@example.com',    crypt('officer123',  gen_salt('bf')), 'officer'),
 ('Farah',          'farah@example.com',    crypt('officer123',  gen_salt('bf')), 'officer');

-- Floor categories from Basement to 5th floor
INSERT INTO floors(code, name, sort_order) VALUES
 ('B', 'Basement', 0), ('G', 'Ground', 1), ('1', '1st Floor', 2), ('2', '2nd Floor', 3),
 ('3', '3rd Floor', 4), ('4', '4th Floor', 5), ('5', '5th Floor', 6);

-- At most three customer types (SAMPLE names and rules; edit in the setup screen)
INSERT INTO customer_types(name, description, grace_days, late_fee_pct_month) VALUES
 ('Individual', 'Single owner buyers (uses the default rules)', NULL, NULL),
 ('Corporate',  'Companies and firms', 30, NULL),
 ('Investor',   'Buyers who bought to resell', 7, 3);

-- Three sample shops per floor (SAMPLE areas and rates per sq ft)
INSERT INTO shops(shop_no, floor_id, area_sqft, rate_per_sqft)
SELECT f.code || '-0' || n, f.id, 250 + n * 50,
       CASE f.code WHEN 'B' THEN 15000 WHEN 'G' THEN 35000 WHEN '1' THEN 28000 WHEN '2' THEN 22000
                   WHEN '3' THEN 18000 WHEN '4' THEN 15000 ELSE 12000 END
  FROM floors f, generate_series(1, 3) n;
