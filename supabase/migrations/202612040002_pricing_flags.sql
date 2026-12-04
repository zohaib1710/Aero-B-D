-- Corner and road facing become Yes/No on each shop; both percentages live in one setting.
SET search_path=app,pg_catalog;
ALTER TABLE document_pricing_settings ADD COLUMN corner_premium_pct numeric(5,2) NOT NULL DEFAULT 10
 CHECK(corner_premium_pct BETWEEN 0 AND 100 AND corner_premium_pct*2=round(corner_premium_pct*2));
-- Blank already added no charge, so "No" leaves every price as it is.
UPDATE shops SET is_corner=COALESCE(is_corner,false),is_road_facing=COALESCE(is_road_facing,false)
 WHERE is_corner IS NULL OR is_road_facing IS NULL;
-- Columns stay nullable: the previous release still sends blanks until it is replaced.
ALTER TABLE shops ALTER COLUMN is_corner SET DEFAULT false, ALTER COLUMN is_road_facing SET DEFAULT false;
-- Existing sales keep their stored percentages; shops.corner_premium_pct is no longer read.
CREATE OR REPLACE FUNCTION fn_quote_sale(p_customer integer,p_shop integer,p_discount numeric DEFAULT NULL,p_additional numeric DEFAULT 0,
 p_rate numeric DEFAULT NULL,p_date date DEFAULT current_date,p_sale integer DEFAULT NULL) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE sh shops%ROWTYPE;s sales%ROWTYPE;pr record;base numeric;rate numeric;pct numeric;premium_pct numeric;premium numeric;discount numeric;net numeric; road_pct numeric:=0;road_amount numeric:=0;road_direction text:='premium';road_flag boolean;
BEGIN
 SELECT * INTO sh FROM shops WHERE id=p_shop;
 IF NOT FOUND THEN RAISE EXCEPTION 'Choose an existing shop'; END IF;
 IF p_sale IS NOT NULL THEN
  SELECT * INTO s FROM sales WHERE id=p_sale;
  IF s.id IS NULL OR s.customer_id<>p_customer OR s.shop_id<>p_shop THEN RAISE EXCEPTION 'Sale pricing identity does not match'; END IF;
  base:=s.original_property_price;rate:=s.pricing_rate;premium_pct:=s.corner_premium_pct;premium:=s.corner_premium_amount;road_pct:=s.road_facing_pct;road_amount:=s.road_facing_amount;road_direction:=s.road_facing_direction;road_flag:=s.road_facing_classification;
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
 discount:=round(base*pct/100,2)+p_additional;
 IF (discount+(CASE WHEN road_direction='discount' THEN road_amount ELSE 0 END))>base THEN RAISE EXCEPTION 'Combined discounts cannot exceed the original property price'; END IF;
 net:=base-discount+premium+CASE WHEN road_direction='discount' THEN -road_amount ELSE road_amount END;
 IF net<=0 THEN RAISE EXCEPTION 'Final property price must be positive'; END IF;
 RETURN jsonb_build_object('list_price',base::text,'discount_pct',pct::text,'percentage_discount_amount',round(base*pct/100,2)::text,
 'additional_discount_amount',p_additional::text,'discount_amount',(discount+CASE WHEN road_direction='discount' THEN road_amount ELSE 0 END)::text,'net_price',net::text,
 'corner_premium_pct',premium_pct::text,'corner_premium_amount',premium::text,'corner_classification',CASE WHEN p_sale IS NULL THEN sh.is_corner ELSE s.corner_classification END,
 'road_facing_classification',road_flag,'road_facing_direction',road_direction,'road_facing_pct',road_pct::text,'road_facing_amount',road_amount::text,'rate_per_sqft',rate::text,'policy_id',pr.policy_id,'policy_source',CASE WHEN pr.policy_id IS NULL THEN 'manual' ELSE 'tenant_floor_policy' END);
END $$;

ALTER FUNCTION fn_quote_sale(integer,integer,numeric,numeric,numeric,date,integer) SET search_path=app,pg_catalog;
