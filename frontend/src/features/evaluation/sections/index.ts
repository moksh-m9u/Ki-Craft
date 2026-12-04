/**
 * Every approach the evaluation tried, in page order: the question each answers, its explanation and example, the
 * result, and its numbers.
 */

import { answers } from "./answers";
import { choosingParts } from "./choosing-parts";
import { dropped } from "./dropped";
import { startHere, whereItLeads } from "./overview";
import { queryVariants } from "./query-variants";
import { searchMethods } from "./search-methods";
import type { Section } from "./types";

export { groups, type Section } from "./types";

export const sections: Section[] = [
  ...startHere, ...searchMethods, ...queryVariants, ...answers, ...choosingParts, ...dropped, ...whereItLeads,
];
