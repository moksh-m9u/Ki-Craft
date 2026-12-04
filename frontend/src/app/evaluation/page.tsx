/** How KiCraft's search and answers were evaluated, as a documentation page. */

import { EvaluationWorkspace } from "@/features/evaluation/evaluation-workspace";
import { publicMetadata } from "@/lib/content/site";

export const metadata = publicMetadata(
  "/evaluation",
  "Evaluation",
  "Every search and answering approach KiCraft tried on 82 datasheet questions, what each one means, a worked example, and what it scored.",
  {
    url: "/kicraft/evaluation-share-card.jpg",
    alt: "The KiCraft evaluation page: answer correctness 62% to 79%, retrieval hit rate at 5 from 63% to 85%, and the " +
          "hit rate of every search method.",
  },
);

/** Render the evaluation workspace; its numbers are a snapshot built from the saved evaluation runs. */
export default function EvaluationPage() {
  return <EvaluationWorkspace />;
}
