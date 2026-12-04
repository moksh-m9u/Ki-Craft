/** The shape of one evaluation section, and the sidebar groups they are listed under, in page order. */

import type { ReactNode } from "react";

export type Section = {
  id: string;
  /** The sidebar group the section is listed under. */
  group: string;
  /** Its name in the sidebar. */
  title: string;
  /** The question the section answers, shown under its title. */
  ask: string;
  /** The result in one line, shown under the explanation. */
  verdict: string;
  /** Whether the approach is live, kept, dropped, the old live search everything is measured against, or a method of measuring. */
  status: "live" | "kept" | "dropped" | "baseline" | "method";
  body: ReactNode;
  /** The results shown at the end of the section, when it has its own figures or tables. */
  numbers?: ReactNode;
};

export const groups = [
  "Start here",
  "Search methods",
  "Query variants",
  "Answers",
  "Choosing parts",
  "Tried and dropped",
  "Where it leads",
];
