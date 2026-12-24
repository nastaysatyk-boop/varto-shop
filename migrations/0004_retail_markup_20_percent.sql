ALTER TABLE products ADD COLUMN supplier_price REAL;

UPDATE products
SET supplier_price = price,
    price = ROUND(price * 1.20)
WHERE supplier_price IS NULL;
