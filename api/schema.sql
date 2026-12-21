PRAGMA foreign_keys = ON;

CREATE TABLE menus (
    id INTEGER PRIMARY KEY,
    menu_name TEXT NOT NULL UNIQUE CHECK (length(trim(menu_name)) > 0),
    cuisine TEXT NOT NULL CHECK (cuisine IN ('thai', 'international')),
    dish_type TEXT NOT NULL CHECK (dish_type IN ('savory', 'sweet')),
    review_status TEXT NOT NULL CHECK (length(trim(review_status)) > 0)
);

CREATE TABLE menu_aliases (
    id INTEGER PRIMARY KEY,
    menu_id INTEGER NOT NULL REFERENCES menus(id),
    alias TEXT NOT NULL UNIQUE CHECK (length(trim(alias)) > 0)
);

CREATE TABLE ingredients (
    id INTEGER PRIMARY KEY,
    ingredient_name TEXT NOT NULL UNIQUE CHECK (length(trim(ingredient_name)) > 0),
    standard_unit TEXT NOT NULL CHECK (length(trim(standard_unit)) > 0),
    review_status TEXT NOT NULL CHECK (length(trim(review_status)) > 0),
    UNIQUE (id, standard_unit)
);

CREATE TABLE recipe_items (
    id INTEGER PRIMARY KEY,
    menu_id INTEGER NOT NULL REFERENCES menus(id),
    ingredient_id INTEGER NOT NULL,
    quantity_per_serving REAL NOT NULL CHECK (quantity_per_serving > 0),
    unit TEXT NOT NULL CHECK (length(trim(unit)) > 0),
    review_status TEXT NOT NULL CHECK (length(trim(review_status)) > 0),
    FOREIGN KEY (ingredient_id, unit)
        REFERENCES ingredients(id, standard_unit),
    UNIQUE (menu_id, ingredient_id)
);

CREATE TABLE products (
    id INTEGER PRIMARY KEY,
    ingredient_id INTEGER NOT NULL REFERENCES ingredients(id),
    store TEXT NOT NULL CHECK (length(trim(store)) > 0),
    product_name TEXT NOT NULL CHECK (length(trim(product_name)) > 0),
    brand TEXT NOT NULL CHECK (length(trim(brand)) > 0),
    pack_size REAL NOT NULL CHECK (pack_size > 0),
    pack_unit TEXT NOT NULL CHECK (length(trim(pack_unit)) > 0),
    price_satang INTEGER NOT NULL CHECK (price_satang > 0),
    collected_date TEXT NOT NULL
        CHECK (
            length(collected_date) = 10
            AND collected_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
            AND date(collected_date, '+0 days') = collected_date
        ),
    product_url TEXT NOT NULL
        CHECK (
            length(trim(product_url)) > 0
            AND product_url GLOB 'https://*'
        ),
    quality_tier INTEGER CHECK (quality_tier IS NULL OR quality_tier >= 1),
    review_status TEXT NOT NULL CHECK (length(trim(review_status)) > 0),
    FOREIGN KEY (ingredient_id, pack_unit)
        REFERENCES ingredients(id, standard_unit)
);

CREATE INDEX recipe_items_menu_id_idx ON recipe_items(menu_id);
CREATE INDEX products_ingredient_store_idx ON products(ingredient_id, store);
