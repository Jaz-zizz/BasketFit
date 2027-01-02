PRAGMA foreign_keys = ON;

CREATE TABLE menus (
    menu_id TEXT PRIMARY KEY NOT NULL CHECK (length(trim(menu_id)) > 0),
    name TEXT NOT NULL UNIQUE CHECK (length(trim(name)) > 0),
    cuisine TEXT NOT NULL CHECK (cuisine IN ('thai', 'international')),
    dish_type TEXT CHECK (dish_type IS NULL OR dish_type IN ('savory', 'sweet')),
    review_status TEXT NOT NULL CHECK (length(trim(review_status)) > 0)
);

CREATE TABLE menu_aliases (
    menu_id TEXT NOT NULL REFERENCES menus(menu_id),
    alias TEXT NOT NULL UNIQUE CHECK (length(trim(alias)) > 0),
    PRIMARY KEY (menu_id, alias)
);

CREATE TABLE variants (
    variant_id TEXT PRIMARY KEY NOT NULL CHECK (length(trim(variant_id)) > 0),
    menu_id TEXT NOT NULL REFERENCES menus(menu_id),
    variant_type TEXT NOT NULL CHECK (variant_type IN ('homemade', 'ready_made')),
    variant_name TEXT NOT NULL CHECK (length(trim(variant_name)) > 0),
    servings REAL NOT NULL CHECK (servings > 0),
    cook_time_min INTEGER NOT NULL CHECK (typeof(cook_time_min) = 'integer' AND cook_time_min > 0),
    steps TEXT NOT NULL CHECK (length(trim(steps)) > 0),
    review_status TEXT NOT NULL CHECK (length(trim(review_status)) > 0)
);

CREATE TABLE ingredients (
    ingredient_name TEXT PRIMARY KEY NOT NULL CHECK (length(trim(ingredient_name)) > 0),
    is_basic_seasoning INTEGER NOT NULL CHECK (is_basic_seasoning IN (0, 1)),
    standard_unit TEXT NOT NULL CHECK (length(trim(standard_unit)) > 0),
    product_name TEXT NOT NULL CHECK (length(trim(product_name)) > 0),
    notes TEXT,
    UNIQUE (ingredient_name, standard_unit)
);

CREATE TABLE recipe_items (
    variant_id TEXT NOT NULL REFERENCES variants(variant_id),
    line_no INTEGER NOT NULL CHECK (typeof(line_no) = 'integer' AND line_no >= 0),
    ingredient_name TEXT NOT NULL,
    quantity REAL NOT NULL CHECK (quantity > 0),
    unit TEXT NOT NULL CHECK (length(trim(unit)) > 0),
    is_basic_seasoning INTEGER NOT NULL CHECK (is_basic_seasoning IN (0, 1)),
    review_status TEXT NOT NULL CHECK (length(trim(review_status)) > 0),
    PRIMARY KEY (variant_id, line_no),
    FOREIGN KEY (ingredient_name, unit)
        REFERENCES ingredients(ingredient_name, standard_unit)
);

-- The 3 stores in the CSV files. Others are added on the admin page (#24). sort_order breaks price ties.
-- No colon in names: the API reads picks as "<ingredient>:<store>".
CREATE TABLE stores (
    name TEXT PRIMARY KEY NOT NULL CHECK (length(trim(name)) > 0 AND instr(name, ':') = 0),
    url TEXT NOT NULL CHECK (url GLOB 'https://*'),
    sort_order INTEGER NOT NULL
);
INSERT INTO stores (name, url, sort_order) VALUES
    ('Lotus''s', 'https://www.lotuss.com/', 1),
    ('Big C', 'https://www.bigc.co.th/', 2),
    ('Tops', 'https://www.tops.co.th/', 3);

CREATE TABLE products (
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
    -- 1 = weighed at the store. pack_quantity is then the step it is bought in and price_satang the price of one step.
    sold_by_weight INTEGER NOT NULL DEFAULT 0 CHECK (sold_by_weight IN (0, 1)),
    FOREIGN KEY (ingredient_name, pack_unit)
        REFERENCES ingredients(ingredient_name, standard_unit)
);

-- One row per product, price, and day; repeated reports only raise report_count.
-- Holds copies of product details and no foreign key, so reseeding products keeps the reports.
-- Nothing about the person who reports is stored.
CREATE TABLE IF NOT EXISTS price_reports (
    id INTEGER PRIMARY KEY,
    store TEXT NOT NULL,
    ingredient_name TEXT NOT NULL,
    product_name TEXT NOT NULL,
    product_url TEXT NOT NULL,
    price_satang INTEGER NOT NULL,
    collected_date TEXT NOT NULL,
    reported_date TEXT NOT NULL,
    report_count INTEGER NOT NULL DEFAULT 1,
    UNIQUE (ingredient_name, product_url, price_satang, reported_date)
);

-- One row per random id and day on which it built a shopping list. No menu, budget, or personal data.
CREATE TABLE IF NOT EXISTS list_days (
    visitor_id TEXT NOT NULL CHECK (length(visitor_id) = 36),
    list_date TEXT NOT NULL,
    PRIMARY KEY (visitor_id, list_date)
) WITHOUT ROWID;

-- A repeat visitor built lists on two different days at most 7 days apart.
DROP VIEW IF EXISTS repeat_use;
CREATE VIEW repeat_use AS
SELECT count(*) AS visitors, coalesce(sum(is_repeat), 0) AS repeat_visitors
FROM (
    SELECT max(EXISTS (
        SELECT 1 FROM list_days later
        WHERE later.visitor_id = d.visitor_id
          AND later.list_date > d.list_date
          AND later.list_date <= date(d.list_date, '+7 days')
    )) AS is_repeat
    FROM list_days d GROUP BY d.visitor_id
);

CREATE INDEX variants_menu_id_idx ON variants(menu_id);
CREATE INDEX recipe_items_ingredient_name_idx ON recipe_items(ingredient_name);
CREATE INDEX products_ingredient_store_date_idx
    ON products(ingredient_name, store, collected_date);
