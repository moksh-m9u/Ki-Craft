/** Format counts and times for labels: evidence, library, limits. */

/** Write a number and its singular or plural item name. */
export function itemCount(count: number, singular: string): string {
  return `${count} ${singular}${count === 1 ? "" : "s"}`;
}

/** A moment as the viewer's own clock shows it, with their time zone: "5:30 AM GMT+5:30". */
export function localTime(moment: number | string): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(moment));
}
