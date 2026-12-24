-- The DROPS XML feed already includes the user's 20% retail markup.
-- Preserve the feed retail price and derive the supplier base price for margin tracking.
ALTER TABLE products ADD COLUMN supplier_price REAL;

UPDATE products
SET supplier_price = ROUND(price / 1.20, 2)
WHERE supplier_price IS NULL;
