import { generateKeyBetween } from 'fractional-indexing';

/**
 * Items are ordered by fractional-index strings, so moving one item only rewrites that item
 * (important once several devices edit the same list).
 */
export interface Ordered {
  order: string;
}

export function byOrder(a: Ordered, b: Ordered): number {
  return a.order < b.order ? -1 : a.order > b.order ? 1 : 0;
}

export function keyBetween(before: string | null | undefined, after: string | null | undefined): string {
  const a = before ?? null;
  const b = after ?? null;
  if (a !== null && b !== null && a >= b) return generateKeyBetween(a, null);
  return generateKeyBetween(a, b);
}

export function keyAfterLast(items: Ordered[]): string {
  let last: string | null = null;
  for (const it of items) if (last === null || it.order > last) last = it.order;
  return keyBetween(last, null);
}

export function keyBeforeFirst(items: Ordered[]): string {
  let first: string | null = null;
  for (const it of items) if (first === null || it.order < first) first = it.order;
  return keyBetween(null, first);
}

/** Order key for placing an item at `index` of `list` (list excludes the moved item, sorted). */
export function keyAtIndex(list: Ordered[], index: number): string {
  return keyBetween(list[index - 1]?.order ?? null, list[index]?.order ?? null);
}
