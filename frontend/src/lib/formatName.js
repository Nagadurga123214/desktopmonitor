/**
 * Formats a display name for the UI.
 * - Words with 1-3 letters are treated as acronyms and uppercased ("hr" -> "HR").
 * - Other words are capitalised ("lokesh kumar" -> "Lokesh Kumar").
 */
export function formatDisplayName(name) {
  if (!name) return name;
  return String(name)
    .split(' ')
    .filter(Boolean)
    .map((word) =>
      word.length <= 3
        ? word.toUpperCase()
        : word.charAt(0).toUpperCase() + word.slice(1)
    )
    .join(' ');
}
