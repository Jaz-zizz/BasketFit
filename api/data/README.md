# Data source location

The data team's source files live in the repository-root `data/` directory. `api/scripts/check-data.mjs` reads those files without editing them. Do not copy, rename, or rewrite the source CSVs as part of this PR.

## Source files

- `menus.csv`, `variants.csv`, `ingredients.csv`, `recipes.csv`, and `products.csv` preserve the current QA format.
- `raw/lotuss_prices_new_2026-12-16.csv`, `raw/bigc_prices_2026-12-16.csv`, and `raw/tops_prices_2026-12-16.csv` are store-specific price sources.
- `raw/makro_prices_2026-12-16.csv` is retained for reference and excluded from `check-data` and any future seed.

Keep the source column names unchanged. `menu_id` and `variant_id` are stable source keys. The checker maps `cuisine` codes `T` and `F` to Thai and international in memory. It maps the legacy `products.csv` source to Lotus's and maps raw price files to stores by their explicit filename. It never imports Makro.

## Allowed values and relationships

- Recipe `unit` must match the ingredient's `units_used` value.
- Each variant has `servings=1`, so recipe `quantity` is per one serving.
- The QA checklist tracks primary ingredients toward a 10-item target, but the backlog does not clearly say whether basic seasonings count. `check-data` reports total and primary counts and flags totals above 10 for PO clarification.
- Product prices and pack sizes are eligible for basket costing only when the checker can parse a fixed full-pack price and a compatible pack size. It does not guess or rewrite ambiguous values.
- The range for `quality_tier`, menu aliases, and `dish_type` are not present in the current source files; `check-data` reports these as incomplete rather than inventing values.

## Product price fields

`products.csv` rows are the Lotus's baseline and store mapping follows the source file, not a new column. Raw store files map by filename. The future seed will convert valid package prices to integer satang in D1. A blank price in a raw row means unavailable at that store; it is not imported. Unit-price rows such as `/Kg`, priced rows with missing/ambiguous package size, and exact ingredient-name mismatches remain diagnostics and are not converted into products. Do not estimate missing values.

## Review status and privacy

The source `review_status` values are evidence fields, not proof that QA completed the checklist. `draft_ai` is never treated as reviewed. The checker reports conflicts between CSV status and the recipe review checklist.

Do not add personal information or PII columns. Keep the source CSVs team-owned. This contract does not authorize edits or seed generation.
