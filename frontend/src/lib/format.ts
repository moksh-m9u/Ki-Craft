/** Format counts in the evidence and library labels. */

/** Write a number and its singular or plural item name. */
export function itemCount(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}
