/** The part selection section: spec cards and the checks in code. */

import { data } from "../data";
import { SpecCard, SelectionWalkthrough, SelectionNumbers } from "../figures/selection";
import type { Section } from "./types";

export const choosingParts: Section[] = [
  {
    id: "selection", group: "Choosing parts", title: "Spec cards", status: "kept",
    ask: "Which part should I use? Why is that not a search problem?",
    verdict: `Right on ${data.selection.outcomes.filter((o) => o.right).length} of ${data.selection.outcomes.length} selection ` +
      `questions, by checking numbers in code rather than searching text.`,
    body: <>
      <p>
        &ldquo;{data.selection.example.question}&rdquo; is arithmetic over each part&rsquo;s ratings, and no search reliably puts
                every candidate
        datasheet&rsquo;s deciding chunk into 5 places. So the selector works in three steps:
      </p>
      <ol>
        <li>
                  <strong>Spec cards.</strong> Once per datasheet, the model reads every chunk and fills a table with one row per
                  version: input and output range, current, headroom, efficiency, temperature range. Every value names the chunk it
                  came from, and code checks the value is printed there.
                </li>
        <li><strong>The need.</strong> Once per question, the model turns the request into numbers.</li>
        <li>
                  <strong>The checks.</strong> Plain code compares every version with the need, says why each one fails, estimates its
                  heat, and ranks what passes. A value a card lacks is reported as unverified, never passed.
                </li>
      </ol>
      <SpecCard />
      <SelectionWalkthrough />
      <p>
        The model only reads; the decision is arithmetic anyone can check line by line. Built properly, the cards become a specification
        table filled when a datasheet is uploaded.
      </p>
    </>,
    numbers: <SelectionNumbers />,
  },
];
