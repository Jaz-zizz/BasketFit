-- Adds the stores table (#24) to a database made before it existed, and keeps every menu, price, and report.
-- Run once, before deploying the code that needs it. New or reseeded databases get this from schema.sql.
CREATE TABLE stores (
    name TEXT PRIMARY KEY NOT NULL CHECK (length(trim(name)) > 0 AND instr(name, ':') = 0),
    url TEXT NOT NULL CHECK (url GLOB 'https://*'),
    sort_order INTEGER NOT NULL
);
INSERT INTO stores (name, url, sort_order) VALUES
    ('Lotus''s', 'https://www.lotuss.com/', 1),
    ('Big C', 'https://www.bigc.co.th/', 2),
    ('Tops', 'https://www.tops.co.th/', 3);

-- SQLite cannot change a CHECK in place, so products is copied into a table with the new store rule.
CREATE TABLE products_new (
    id INTEGER PRIMARY KEY,
    ingredient_name TEXT NOT NULL,
    store TEXT NOT NULL REFERENCES stores(name) ON UPDATE CASCADE,
    product_name TEXT NOT NULL CHECK (length(trim(product_name)) > 0),
    brand TEXT NOT NULL CHECK (length(trim(brand)) > 0),
    pack_quantity REAL NOT NULL CHECK (pack_quantity > 0),
    pack_unit TEXT NOT NULL CHECK (length(trim(pack_unit)) > 0),
    price_satang INTEGER NOT NULL CHECK (typeof(price_satang) = 'integer' AND price_satang > 0),
    collected_date TEXT NOT NULL CHECK (
        length(collected_date) = 10
        AND collected_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
        AND date(collected_date, '+0 days') = collected_date
    ),
    product_url TEXT NOT NULL CHECK (
        length(trim(product_url)) > 8
        AND product_url GLOB 'https://*'
    ),
    quality_tier INTEGER CHECK (
        quality_tier IS NULL
        OR (typeof(quality_tier) = 'integer' AND quality_tier >= 1)
    ),
    FOREIGN KEY (ingredient_name, pack_unit)
        REFERENCES ingredients(ingredient_name, standard_unit)
);
INSERT INTO products_new
    (id, ingredient_name, store, product_name, brand, pack_quantity, pack_unit, price_satang, collected_date, product_url, quality_tier)
SELECT id, ingredient_name, store, product_name, brand, pack_quantity, pack_unit, price_satang, collected_date, product_url, quality_tier
FROM products;
DROP TABLE products;
ALTER TABLE products_new RENAME TO products;
CREATE INDEX products_ingredient_store_date_idx
    ON products(ingredient_name, store, collected_date);
