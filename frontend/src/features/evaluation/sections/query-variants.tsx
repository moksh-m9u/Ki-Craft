/** The query variant sections: the question as typed, rewrites, HyDE, summary HyDE, and fusion. */

import { data, strategy } from "../data";
import { VariantNumbers, SearchText } from "../figures/retrieval";
import type { Section } from "./types";

const example = data.retrieval.example;
const pct = (method: string, variant = "question") => `${strategy(method, variant).all}%`;

export const queryVariants: Section[] = [
  {
    id: "question", group: "Query variants", title: "The question as typed", status: "kept",
    ask: "What are query variants, and what is the baseline?",
    verdict: "The plain question is the baseline every variant is measured against, and none beat it on hybrid search by more than noise.",
    body: <>
      <p>
        A query variant changes <em>what</em> is searched for, not <em>how</em>. A language model (Gemini 3.5 Flash-Lite) rewrites the
        question in some way before the search. Each variant was generated once per question and saved, so every search method sees exactly
        the same text and the results can be reproduced. In use, each would cost one model call per question before the search could start.
      </p>
      <p>Every variant below is shown on the same question. As typed, it is:</p>
      <SearchText label="Question" text={example.question} />
      <p>Compare search methods in the <a href="#retrieval-matrix">Question column of the retrieval matrix</a>.</p>
    </>,
  },
  {
    id: "rewrite", group: "Query variants", title: "Rewrite and Q + rewrite", status: "dropped",
    ask: "Does rewriting the question into a search query help?",
    verdict: `No. Replacing the question drifts: hybrid falls from ${pct("hybrid")} to ${pct("hybrid", "rewrite")}. Keeping the ` +
      `question and adding the rewrite recovers it (${pct("hybrid", "q + rewrite")}), but no better.`,
    body: <>
      <p>
        <strong>Rewrite</strong> asks the model to turn the question into a keyword query with the parameter names, synonyms and units a
        datasheet would use, and searches with that alone:
      </p>
      <SearchText label="Rewrite" text={example.variants.rewrite} />
      <p>
        It added the missing &ldquo;maximum&rdquo;, but also a spread of other terms, which pull the search toward several topics
                at once. Table
        questions with the live search fall from {strategy("mmr 0.5 (live)", "question").by_type.table}% to{" "}
                {strategy("mmr 0.5 (live)", "rewrite").by_type.table}%.
      </p>
      <p>
        <strong>Q + rewrite</strong> keeps the question and adds the rewrite after it (the Query2doc approach), so the question&rsquo;s own
        words anchor the search:
      </p>
      <SearchText label="Q + rewrite" text={`${example.question} ${example.variants.rewrite}`} />
    </>,
    numbers: <VariantNumbers variant="rewrite" />,
  },
  {
    id: "hyde", group: "Query variants", title: "HyDE and Q + HyDE", status: "dropped",
    ask: "What is HyDE, and is it worth a model call per question?",
    verdict: `It helps the weaker methods (MMR 0.9: ${pct("mmr 0.9")} to ${pct("mmr 0.9", "hyde")}), not hybrid: ` +
      `${pct("hybrid", "hyde")} against ${pct("hybrid")}, within noise, for a model call every time.`,
    body: <>
      <p>
        <strong>HyDE</strong> (hypothetical document embeddings) asks the model to write the passage a datasheet might contain to answer the
        question, and searches with that passage instead of the question. A made-up answer reads more like the real answer than a question
        does. The prompt asks it to leave out any value it is unsure of, so a wrong number cannot pull the search astray:
      </p>
      <SearchText label="HyDE" text={example.variants.hyde} />
      <p>
        <strong>Q + HyDE</strong> searches with the question followed by that passage. On hybrid search it scores{" "}
                {pct("hybrid", "q + hyde")},
        but on the datasheets the user chose, where hybrid is at its best, it adds nothing{" "}
                ({pct("hybrid, chosen docs", "q + hyde")} against{" "}
        {pct("hybrid, chosen docs")}). HyDE also invents parts the question never named, such as an LMC555 for &ldquo;a 555 timer&rdquo;.
      </p>
    </>,
    numbers: <VariantNumbers variant="hyde" />,
  },
  {
    id: "summary-hyde", group: "Query variants", title: "Summary HyDE", status: "dropped",
    ask: "What is summary HyDE, and why did it do worse?",
    verdict: `Worse with hybrid search: ${pct("hybrid", "summary hyde")} against ${pct("hybrid")}. The shared template of the ` +
      `summaries drowns out the content.`,
    body: <>
      <p>
        The index does not embed datasheet text; it embeds the vision model&rsquo;s summary of each chunk, and those summaries follow one
        template: &ldquo;This chunk details &hellip; Questions this chunk answers: 1. &hellip; 2. &hellip;&rdquo;. Summary HyDE asks
                the model to write
        a fake summary in that same form, on the theory that a query shaped like the stored items should match them best:
      </p>
      <SearchText label="Summary HyDE" text={example.variants.summary_hyde} />
      <p>
        It does the opposite. 212 of the 310 summaries begin &ldquo;This chunk details&rdquo;, so a query in that template matches every
        chunk&rsquo;s template rather than the right chunk&rsquo;s content. <strong>Q + summary HyDE</strong> (the question followed
                by the fake
        summary) softens the loss but does not remove it ({pct("hybrid", "q + summary hyde")}). The same template sits in every
                stored vector,
        which may blur all embedding search; testing that would mean re-embedding the library.
      </p>
    </>,
    numbers: <VariantNumbers variant="summary hyde" />,
  },
  {
    id: "fusion", group: "Query variants", title: "Fusion", status: "dropped",
    ask: "What if every phrasing is searched and the results are merged?",
    verdict: `It ties the plain question on hybrid (${pct("hybrid", "fusion")}) for three model calls and four searches per ` +
      `question. It does help keyword search alone (${pct("keyword", "fusion")}).`,
    body: <>
      <p>
        Fusion merges result lists, not texts. The question, the rewrite, the HyDE passage and the summary HyDE are each searched on their
        own, and their four rankings are merged with the same RRF formula hybrid search uses. A chunk that ranks well whichever way the
        question is phrased rises to the top.
      </p>
      <p>
        On keyword search alone it is a large gain, from {pct("keyword")} to {pct("keyword", "fusion")}: four phrasings bring in the
        synonyms BM25 cannot see. Hybrid search already gets most of that from its embedding half, so there it gains nothing.
      </p>
    </>,
    numbers: <VariantNumbers variant="fusion" />,
  },
];
