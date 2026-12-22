# Check the v4 source CSVs

Run the checker from `api/`:

```sh
npm run check-data
npm test
```

The default input is the repository-root `data/` directory. To check another directory with the same layout, pass its path:

```sh
npm run check-data -- /path/to/data
```

The checker reads the five top-level source CSVs and the Lotus's, Big C, and Tops raw price CSVs under `data/raw/`. It does not read the Makro file, edit CSVs, create a seed, or write to a database. Tests use synthetic in-memory CSV fixtures.

## Results and diagnostics

- `PASS` exits with code `0` when the checker finds no errors or unresolved gaps.
- `INCOMPLETE` exits with code `2` when the source is structurally valid but has missing or unresolved data.
- `ERROR` exits with code `1` when a required core file, exact header, or source invariant is invalid.

Each issue includes its source file and physical CSV line when a row caused it. `COUNTS` reports menu, variant, ingredient, recipe-row, product, and eligible-product totals. `ELIGIBLE_PRODUCTS_BY_STORE` reports eligible rows by store. `RECIPE_LINES` reports total recipe lines and primary ingredients for every variant. The 10-ingredient rule remains incomplete when total lines exceed 10. The checker does not decide whether basic seasonings count toward the cap.

A row marked `reviewed` in a source CSV does not prove that QA verified it. The checker cross-checks `docs/recipe-review-checklist.md` when present and reports `INCOMPLETE` if it contains unchecked items while the CSV claims reviewed rows; it never treats the CSV status alone as sign-off.

## Source headers

Headers and their order must match these source files exactly:

```text
menus.csv: menu_id,name,cuisine,variant_count,review_status
variants.csv: variant_id,menu_id,variant_type,variant_name,servings,cook_time_min,steps,review_status
ingredients.csv: ingredient_name,is_basic_seasoning,units_used,product_name,notes
recipes.csv: variant_id,line_no,ingredient_name,quantity,unit,is_basic_seasoning,review_status,reviewed_by
products.csv: ingredient_name,brand,pack_size,price,collected_date,product_url
raw/lotuss_prices_new_2026-12-16.csv: ingredient_name,product_name,brand,pack_size,price,product_url,collected_date,note
raw/bigc_prices_2026-12-16.csv: ingredient_name,product_name,brand,pack_size,price,product_url,collected_date,note
raw/tops_prices_2026-12-16.csv: ingredient_name,product_name,brand,pack_size,price,product_url,collected_date,note
```

The checker maps `products.csv` and the Lotus's raw file to Lotus's. It maps each other raw file to its named store. It normalizes cuisine `T` and `F` in memory only. It matches product ingredient names exactly and never guesses aliases.

## Validation and unresolved source data

The checker validates unique menu and variant IDs, menu-to-variant counts, recipe references, positive recipe quantities, recipe units, seasoning flags, ISO collection dates, positive prices, and HTTPS product URLs. It also enforces the 40-menu, 20-Thai, 20-international, and 100-ingredient bounds.

Pack sizes are eligible only when a single positive amount and unit are explicit. The checker converts `kg` to `g`, `L` to `ml`, and `cc` to `ml` for compatibility checks; discrete units count only when their spelling exactly matches `units_used`. It does not infer a size from nested labels, variable-weight prices, or missing values. Such product rows remain incomplete. Product ingredient names that do not exactly match the ingredient master remain incomplete and do not count as price coverage.

Aliases, `dish_type`, and `quality_tier` are not present in the v4 source files, so the checker reports them as unresolved. A raw row with blank price is treated as unavailable for that store, not as an error; the checker reports a canonical ingredient only when it has no eligible product at any allowed store. A priced row with missing or ambiguous pack data remains incomplete. No source value is repaired or rewritten.
