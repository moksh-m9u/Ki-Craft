/** The search method sections: similarity, MMR, keyword, hybrid, and datasheet filters. */

import { data, formatInterval, strategy } from "../data";
import { Bars } from "../figures/shared";
import { MethodNumbers, RankedLists, WordWeights, RrfArithmetic } from "../figures/retrieval";
import type { Section } from "./types";

const example = data.retrieval.example;
const pct = (method: string, variant = "question") => `${strategy(method, variant).all}%`;

export const searchMethods: Section[] = [
  {
    id: "similarity", group: "Search methods", title: "Similarity (embedding)", status: "method",
    ask: "What is embedding search, and where does it fail?",
    verdict: `${pct("similarity")} of questions. Strong on meaning, weak on exact part numbers and on questions whose ` +
      `answer is "not stated".`,
    body: <>
      <p>
        At ingestion, a vision model wrote a summary of every chunk, and IBM&rsquo;s Granite embedding model turned each summary into a
        list of 768 numbers that captures its meaning. A question is turned into the same kind of list, and the chunks whose lists point in
        the most similar direction (cosine similarity) come first. The top 5 go to the model.
      </p>
      <p>
        Because it matches meaning, &ldquo;largest&rdquo; can find &ldquo;maximum&rdquo;. But every LM555 chunk is about the
                LM555, so they all
        look alike: for <em>{example.question}</em> the five most similar chunks score between{" "}
                {example.dense[4].similarity.toFixed(3)} and{" "}
        {example.dense[0].similarity.toFixed(3)}, and the chunk with the answer is 6th at{" "}
                {example.dense[5].similarity.toFixed(3)}, just out of reach.
      </p>
      <p>
        Giving the model 8 chunks instead of 5 lifts it to {pct("similarity, 8 chunks")}, at the cost of a longer prompt every time; the
        other methods get there with 5.
      </p>
    </>,
    numbers: <MethodNumbers method="similarity" />,
  },
  {
    id: "mmr", group: "Search methods", title: "MMR (old live search)", status: "baseline",
    ask: "Why did the old live search, MMR, score lowest?",
    verdict: `${pct("mmr 0.5 (live)")} of questions, the lowest of all methods. Less variety (λ 0.9) gives ${pct("mmr 0.9")}.`,
    body: <>
      <p>
        Maximal Marginal Relevance takes the 20 nearest chunks and picks 5 of them one at a time, each time balancing how relevant a chunk
        is against how different it is from the chunks already picked. The setting λ = 0.5 gives the two equal weight. It is meant to
        avoid five near-copies of the same passage.
      </p>
      <p>
        Datasheets are the wrong shape for it. Each one has 29 to 77 chunks about the same part, so the answer chunk usually has close
        neighbours, and pushing for variety swaps it for a neighbour that says something else. Tables suffer most: MMR
        finds the answer for {strategy("mmr 0.5 (live)", "question").by_type.table}% of table questions, against{" "}
        {strategy("similarity", "question").by_type.table}% for plain similarity.
      </p>
    </>,
    numbers: <MethodNumbers method="mmr 0.5 (live)" />,
  },
  {
    id: "keyword", group: "Search methods", title: "Keyword (BM25)", status: "method",
    ask: "How does keyword search (BM25) decide which chunk matches?",
    verdict: `${pct("keyword")} of questions, and ${strategy("keyword", "question").by_type.not_stated}% of "not stated" ` +
      `questions against ${strategy("similarity", "question").by_type.not_stated}% for embeddings.`,
    body: <>
      <p>
        BM25 scores a chunk by the words it shares with the question, over the chunk&rsquo;s summary, its original text and
                its tables. Three
        things set how much each shared word counts:
      </p>
      <ol>
        <li>
                  <strong>Rarity.</strong> A word found in few chunks says a lot; a word in almost every chunk says almost nothing.
                  Every word counts, but rare ones count far more.
                </li>
        <li>
                  <strong>Repeats, with diminishing returns.</strong> Saying &ldquo;RB&rdquo; five times scores more than once, but
                  not five times as much.
                </li>
        <li><strong>Length.</strong> A long chunk mentions everything a little, so its scores are scaled down.</li>
      </ol>
      <p>How much each word of the example question counts, across the 310 chunks:</p>
      <WordWeights />
      <p>
        &ldquo;Largest&rdquo; counts for nothing: no chunk uses it, because the datasheet says &ldquo;maximum&rdquo;.
                Keyword search cannot see synonyms;
        embedding search can. That is why the two are combined.
      </p>
    </>,
    numbers: <MethodNumbers method="keyword" />,
  },
  {
    id: "hybrid", group: "Search methods", title: "Hybrid (RRF)", status: "live",
    ask: "What does hybrid search combine, and how?",
    verdict: `${pct("hybrid")} of questions with no model call: ${formatInterval(data.retrieval.against_live[0])} over MMR, ` +
      `the old live search. Live in KiCraft since 3 December 2026.`,
    body: <>
      <p>
        Hybrid search runs embedding search and keyword search separately, then merges their two rankings with
        <strong> Reciprocal Rank Fusion</strong>. Each chunk earns 1 / (60 + its rank) from each list it appears in (the top 50
                of each), and the two
        are added. Only positions are used, never the raw scores, so a cosine of 0.82 never has to be compared with a BM25 score of 14.
      </p>
      <p>Worked through on <em>{example.question}</em> The answer is in chunk 8 of the LM555 datasheet (marked):</p>
      <RankedLists />
      <RrfArithmetic />
      <p>
        Chunk 8 is only 6th by meaning and 3rd by words, yet it comes first, because it is good in both lists. A chunk that
                tops one list but
        is far down the other loses to it. The constant 60, from the original RRF paper, flattens the curve so that agreement between the
        two lists matters more than either list&rsquo;s first place. The two methods fail on different questions, and each rescues the
        other&rsquo;s misses.
      </p>
    </>,
    numbers: <MethodNumbers method="hybrid" />,
  },
  {
    id: "filters", group: "Search methods", title: "Datasheet filters", status: "kept",
    ask: "Does it help to search only the datasheets the question is about?",
    verdict: `Yes: ${pct("hybrid, named docs")} on the datasheets the question names, ` +
      `${pct("hybrid, chosen docs")} on the ones the user chose. ` +
      `Forcing turns between datasheets lowers it to ${pct("hybrid, per named doc")}.`,
    body: <>
      <p>Three ways to keep the search to the right datasheets, all on top of hybrid search:</p>
      <ul>
        <li>
          <strong>Named datasheets</strong> ({pct("hybrid, named docs")}). If the question names a part, search only its datasheet. A
          datasheet matches on its number, so &ldquo;LM317T&rdquo; finds the LM317, and &ldquo;555&rdquo; finds both the LM555
                    and the NE555. A question
          that names no part searches everything.
        </li>
        <li>
          <strong>Chosen datasheets</strong> ({pct("hybrid, chosen docs")}). The user picks the datasheets before asking, as they will
          when they upload their own. This is the best result with no model call.
        </li>
        <li>
          <strong>Per named datasheet</strong> ({pct("hybrid, per named doc")}). When a question names several parts, take the best chunk of
          each in turn, so every part is represented. It sounds fair but spends places on weak chunks of a part that has nothing to say.
        </li>
      </ul>
      <p>
              The filters help most where search is easily distracted: figure questions reach{" "}
              {strategy("hybrid, chosen docs", "question").by_type.figure}% on the chosen datasheets.
            </p>
    </>,
    numbers: <div className="eval-numbers">
      <h3>Hybrid, all questions</h3>
      <Bars rows={[
        { label: "All datasheets", value: strategy("hybrid", "question").all, tone: "hybrid" },
        { label: "Per named datasheet", value: strategy("hybrid, per named doc", "question").all, tone: "hybrid" },
        { label: "Named datasheets", value: strategy("hybrid, named docs", "question").all, tone: "hybrid" },
        { label: "Chosen datasheets", value: strategy("hybrid, chosen docs", "question").all, tone: "hybrid", strong: true },
      ]} />
      <MethodNumbers method="hybrid, chosen docs" />
    </div>,
  },
];
