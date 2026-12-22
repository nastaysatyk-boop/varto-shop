-- Speed up exact supplier category and descendant lookups.
CREATE INDEX IF NOT EXISTS idx_products_available_category_path_name
  ON products(category_path, name)
  WHERE stock > 0;
