# Data contract

The CSV files in this directory are the source data. They contain headers only until the data team supplies reviewed records. Do not add sample records, guessed quantities, prices, package sizes, or dates.

## Files and headers

- `menus.csv`: `menu_name,cuisine,dish_type,review_status`
- `menu_aliases.csv`: `menu_name,alias`
- `ingredients.csv`: `ingredient_name,standard_unit,review_status`
- `recipes.csv`: `menu_name,ingredient_name,quantity_per_serving,unit,review_status`
- `products.csv`: `ingredient_name,store,product_name,brand,pack_size,pack_unit,price_baht,collected_date,product_url,quality_tier,review_status`

Keep the column names and order unchanged. CSV files do not include database IDs. `menu_name` and `ingredient_name` are canonical names and must be unique in their respective files. `menu_aliases.csv` and `recipes.csv` refer to menus by `menu_name`. `recipes.csv` and `products.csv` refer to ingredients by `ingredient_name`; a later seed maps these names to internal integer IDs.

## Allowed values and relationships

- `cuisine` is `thai` or `international` (lowercase values).
- `dish_type` is `savory` or `sweet`.
- `store` is `Lotus's`, `Big C`, or `Tops`. Makro is excluded.
- Each recipe `unit` must exactly match the referenced ingredient's `standard_unit`.
- `quantity_per_serving` and `pack_size` must be positive numbers.
- `pack_unit` and recipe `unit` must match the ingredient's `standard_unit`. Normalize package quantity to that unit before adding product rows.
- `quality_tier` is optional. When set, it is an integer greater than or equal to 1. No maximum is defined.

## Product price fields

`price_baht` is the price for the full package, not a prorated ingredient amount. The future seed command will convert it exactly to integer satang in D1. `collected_date` must be a valid ISO 8601 calendar date in `YYYY-MM-DD` form. `product_url` must link to the product page and use `https://`. Record the store, normalized package size, full package price, collection date, and product URL for every product row. Do not estimate missing values.

## Review status and privacy

Provide a non-empty `review_status` wherever the header includes that field. `draft_ai` means the record has not been reviewed and must not be presented as reviewed. Use the team's assigned status values; this contract does not define additional status names.

Do not add personal information or PII columns. Do not add menu, recipe, or product records until the data team supplies them.
