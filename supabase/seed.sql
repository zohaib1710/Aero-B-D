-- Development only. Never run seeds on a migrated database.
SET search_path=app,pg_catalog;
INSERT INTO settings(key,value,note) VALUES
('grace_days','15','Default grace days'),('late_fee_rate_pct_month','2','Default monthly late fee percentage'),
('min_booking_pct','10','Minimum booking percentage'),('max_discount_pct_no_approval','5','Discount approval threshold'),
('reminder_days_before_due','3','First reminder days before due'),('alert_days_before_due','7','Due-soon alert window'),('complete_alert_days','30','Recent completion window');
INSERT INTO floors(code,name,sort_order) VALUES('B','Basement',0),('G','Ground',1),('1','1st Floor',2),('2','2nd Floor',3),('3','3rd Floor',4),('4','4th Floor',5),('5','5th Floor',6);
INSERT INTO customer_types(name,description,grace_days,late_fee_pct_month) VALUES('Individual','Uses default rules',NULL,NULL),('Corporate','Companies and firms',30,NULL),('Investor','Investment buyers',7,3);
