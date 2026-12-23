# Data source location

The data team's source files live in the repository-root `data/` directory. `api/scripts/check-data.mjs` reads those files without editing them. Do not copy, rename, or rewrite the source CSVs as part of this PR.

## Source files

- `menus.csv`, `menu_aliases.csv`, `variants.csv`, `ingredients.csv`, and `recipes.csv` preserve the current QA format.
- `prices-all-2026-12-22.csv` is the single price source for Lotus's, Big C, and Tops.
- `products.csv` and `raw/` are earlier collection files, retained for reference and excluded from `check-data` and any future seed.

Keep the source column names unchanged. `menu_id` and `variant_id` are stable source keys. The checker maps `cuisine` codes `T` and `F` to Thai and international in memory.

## Allowed values and relationships

- Recipe `unit` must match the ingredient's `units_used` value.
- Each variant has `servings=1`, so recipe `quantity` is per one serving.
- Each variant may have at most 10 primary ingredients. Basic seasonings (`is_basic_seasoning=1`) do not count. `check-data` reports total and primary counts and raises an `ERROR` when primary ingredients exceed 10.
- Product prices and pack sizes are eligible for basket costing only when the checker can parse a fixed full-pack price and a compatible pack size. It does not guess or rewrite ambiguous values.
- The range for `quality_tier` and `dish_type` are not present in the current source files; `check-data` reports these as incomplete rather than inventing values.

## Product price fields

Each row names its `store`. `pack_qty` is in `pack_unit`, so 5 กก. is `5000` with `ก.`. The future seed will convert valid package prices to integer satang in D1. Leave out products a store does not sell. Rows with `sold_by_weight=1`, priced rows with missing/ambiguous package size, and exact ingredient-name mismatches remain diagnostics and are not converted into products. Do not estimate missing values.

## Review status and privacy

The source `review_status` values are evidence fields, not proof that QA completed the checklist. `draft_ai` is never treated as reviewed. The checker reports conflicts between CSV status and the recipe review checklist.

Do not add personal information or PII columns. Keep the source CSVs team-owned. This contract does not authorize edits or seed generation.
