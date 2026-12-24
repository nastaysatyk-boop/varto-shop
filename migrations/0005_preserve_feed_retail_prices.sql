-- The DROPS XML feed already includes the user's 20% retail markup.
-- Migration 0004 added another 20%; restore the feed retail price and derive base cost.
UPDATE products
SET price = supplier_price,
    supplier_price = ROUND(supplier_price / 1.20, 2)
WHERE supplier_price IS NOT NULL;
