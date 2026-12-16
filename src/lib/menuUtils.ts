import { MenuItem } from '../types';

/**
 * Deduplicates menu items by dish_name (case-insensitive and trimmed).
 * If multiple items have the same name (e.g. across multiple dates or weeks),
 * only the first instance is kept.
 */
export function deduplicateMenuItems(items: MenuItem[]): MenuItem[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = (item.dish_name || '').trim().toLowerCase();
    if (!key || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/**
 * Deduplicates an array of dish names, preserving order and formatting.
 */
export function deduplicateDishNames(names: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const name of names) {
    const key = (name || '').trim().toLowerCase();
    if (key && !seen.has(key)) {
      seen.add(key);
      result.push(name.trim());
    }
  }
  return result;
}
