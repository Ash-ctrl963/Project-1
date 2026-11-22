/** Returns the first element of an array, throwing if it's empty. Exists
 * purely so tests can destructure "the one row I expect" without fighting
 * TypeScript's noUncheckedIndexedAccess at every call site. */
export function first<T>(arr: readonly T[]): T {
  const value = arr[0];
  if (value === undefined) {
    throw new Error("Expected at least one element, got an empty array");
  }
  return value;
}
