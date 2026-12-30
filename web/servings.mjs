// Same limits as the API (api/src/index.js).
export const MIN_SERVINGS = 1;
export const MAX_SERVINGS = 10;

export function isServings(value) {
  return Number.isInteger(value) && value >= MIN_SERVINGS && value <= MAX_SERVINGS;
}

// Stops at the limits instead of going past them.
export function stepServings(servings, step) {
  return Math.min(MAX_SERVINGS, Math.max(MIN_SERVINGS, servings + step));
}
