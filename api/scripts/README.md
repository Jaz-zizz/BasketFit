# Check the CSV data

Run the checker from `api/`:

```sh
npm run check-data
npm test
```

To check another data directory, pass its path with `npm run check-data -- /path/to/data`.
The checker reads five CSV files and never changes them or writes a database or seed file.

## Results

- `PASS` exits with code `0`. The dataset meets all completeness and validation rules.
- `INCOMPLETE` exits with code `2`. The CSV files and rows are valid, but the dataset is not fully populated.
- `ERROR` exits with code `1`. A file is missing, a header is wrong, or data violates a validation rule.

Warnings do not change the exit code. `draft_ai` rows are reported as not reviewed.
A missing `quality_tier` is also a warning because its allowed range is unresolved.
The checker does not infer a tier range, serving limit, stale-price threshold, leftover threshold, or update schedule.

## CSV rules

Headers must match these names and order exactly:

```text
menus.csv: menu_name,cuisine,dish_type,review_status
menu_aliases.csv: menu_name,alias
ingredients.csv: ingredient_name,standard_unit,review_status
recipes.csv: menu_name,ingredient_name,quantity_per_serving,unit,review_status
products.csv: ingredient_name,store,product_name,brand,pack_size,pack_unit,price_baht,collected_date,product_url,quality_tier,review_status
```

CSV quoting supports commas, escaped quotes, and newlines inside quoted fields.
The checker requires 40 menus, with 20 `thai` and 20 `international` menus.
Menus use `savory` or `sweet` as `dish_type`.
A menu can use at most 10 ingredients, and the dataset can contain at most 100 ingredients.
Each menu needs a recipe and an alias. Each ingredient needs a product.
Recipe units and product pack units must match the ingredient's `standard_unit`.

Products must use `Lotus's`, `Big C`, or `Tops` as the store.
Pack size and recipe quantity must be positive numbers.
Price must be greater than zero and use no more than two decimal places.
The collection date must be a real `YYYY-MM-DD` date, and the product URL must use `https://`.
Set `quality_tier` to a positive integer when its range is decided.
