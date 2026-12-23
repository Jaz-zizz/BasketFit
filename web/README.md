# Web app

Sprint 1 #4 adds budget entry and validation with vanilla HTML/CSS/JavaScript. The field preserves the exact text entered and emits `basketfit:budgetchange` with the amount in satang only after valid input. Invalid values keep the last valid budget and do not request recalculation.

The shopping-list calculation will be connected after the approved menu/product data and the list engine are available. No framework or dependency is used.

Run the behavior tests from this directory with:

```sh
node --test budget.test.mjs
```
