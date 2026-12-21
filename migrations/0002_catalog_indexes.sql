-- Speed up public catalog queries that filter available products and sort by name.
CREATE INDEX IF NOT EXISTS idx_products_available_name
  ON products(name)
  WHERE stock > 0;

CREATE INDEX IF NOT EXISTS idx_products_available_category_name
  ON products(category, name)
  WHERE stock > 0;
