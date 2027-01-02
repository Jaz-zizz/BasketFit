-- Adds products.sold_by_weight to a database made before it existed. Every existing product is a fixed pack, so it gets 0.
-- Run once, after 2027-01-stores.sql and before deploying the code that needs it. It does not add any weighed product.
ALTER TABLE products ADD COLUMN sold_by_weight INTEGER NOT NULL DEFAULT 0 CHECK (sold_by_weight IN (0, 1));
