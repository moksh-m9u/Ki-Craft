/** How KiCraft's search and answers were evaluated, as a documentation page. */

import { EvaluationWorkspace } from "@/features/evaluation/evaluation-workspace";
import { publicMetadata } from "@/lib/content/site";

export const metadata = publicMetadata(
  "/evaluation",
  "Evaluation",
  "Every search and answering approach KiCraft tried on 82 datasheet questions, what each one means, a worked example, and what it scored.",
);

/** Render the evaluation workspace; its numbers are a snapshot built from the saved evaluation runs. */
export default function EvaluationPage() {
  return <EvaluationWorkspace />;
}
