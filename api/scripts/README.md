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

The checker reads `menus.csv`, `menu_aliases.csv`, `variants.csv`, `ingredients.csv`, `recipes.csv`, and `prices-all-2026-12-22.csv`, the single price source for Lotus's, Big C, and Tops. When a new price round replaces the file, update `PRICE_FILE` in `check-data.mjs`. It does not read `products.csv` or `data/raw/`, edit CSVs, or write to a database. `build-seed.mjs` reuses its results to write local test data; see `api/README.md`. Tests use synthetic in-memory CSV fixtures.

## Results and diagnostics

- `PASS` exits with code `0` when the checker finds no errors or unresolved gaps.
- `INCOMPLETE` exits with code `2` when the source is structurally valid but has missing or unresolved data.
- `ERROR` exits with code `1` when a required core file, exact header, or source invariant is invalid.

Each issue includes its source file and physical CSV line when a row caused it. `COUNTS` reports menu, variant, ingredient, recipe-row, product, and eligible-product totals. `ELIGIBLE_PRODUCTS_BY_STORE` reports eligible rows by store. `RECIPE_LINES` reports total recipe lines and primary ingredients for every variant. More than 10 primary ingredients in a variant is an `ERROR`; basic seasonings do not count toward the cap.

A row marked `reviewed` in a source CSV does not prove that QA verified it. The checker cross-checks `docs/recipe-review-checklist.md` when present and reports `INCOMPLETE` if it contains unchecked items while the CSV claims reviewed rows; it never treats the CSV status alone as sign-off.

## Source headers

Headers and their order must match these source files exactly:

```text
menus.csv: menu_id,name,cuisine,variant_count,review_status
menu_aliases.csv: menu_name,alias
variants.csv: variant_id,menu_id,variant_type,variant_name,servings,cook_time_min,steps,review_status
ingredients.csv: ingredient_name,is_basic_seasoning,units_used,product_name,notes
recipes.csv: variant_id,line_no,ingredient_name,quantity,unit,is_basic_seasoning,review_status,reviewed_by
prices-all-2026-12-22.csv: store,ingredient_name,product_name,brand,pack_qty,pack_unit,pack_count,sold_by_weight,price,is_promo,in_stock,match,product_url,collected_date,collected_by,note,quality_tier,tier_review_status
```

The `store` column must be `Lotus's`, `Big C`, or `Tops`. The checker normalizes cuisine `T` and `F` in memory only. It matches product ingredient names exactly and never guesses aliases.

## Validation and unresolved source data

The checker validates unique menu and variant IDs, menu-to-variant counts, recipe references, positive recipe quantities, recipe units, seasoning flags, ISO collection dates, positive prices, and HTTPS product URLs. It also enforces the 40-menu, 20-Thai, 20-international, and 100-ingredient bounds.

A pack is `pack_qty` × `pack_count` in `pack_unit`, and is eligible only when all three are explicit and positive. When `product_name` states exactly one size, a different `pack_qty` is an `ERROR`; this catches unit slips such as 150 ก. stored as `150000`. Rows with `sold_by_weight=1` or `in_stock=0` are not eligible; a blank `in_stock` counts as available. The checker converts `kg` to `g`, `L` to `ml`, and `cc` to `ml` for compatibility checks; discrete units count only when their spelling exactly matches `units_used`. It does not infer missing values. Such product rows remain incomplete. Product ingredient names that do not exactly match the ingredient master remain incomplete and do not count as price coverage.

`menu_name` in `menu_aliases.csv` must match a menu exactly, and each alias must be unique. `dish_type` is not present in the source files, so the checker reports it as unresolved. `quality_tier` must be blank, 1, 2, or 3; a product with a tier also needs `tier_review_status` (`draft_ai` or `reviewed`). Draft tiers are reported as one `WARNING`, and a blank tier is never used as an upgrade. Leave out products a store does not sell; a row with a blank price is incomplete. The checker reports a canonical ingredient only when it has no eligible product at any allowed store. A priced row with missing or ambiguous pack data remains incomplete. No source value is repaired or rewritten.
