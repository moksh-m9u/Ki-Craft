/**
 * What an empty chat shows: a prompt, suggested questions, and the parts that can be asked about.
 * Phones show only the prompt and the three suggestions (ask-chat.css); the parts stay a tap away
 * in the sidebar's Document library.
 */

import { partInfo, starterQuestion } from "@/lib/content/parts";
import { documentName, useDocuments } from "@/lib/documents";
import { suggestedQuestions } from "@/lib/content/questions";

type Props = {
  /** Ids of the parts in the library. */
  indexed: string[];
  /** Whether the API is still waking, so the first answer will be slow. */
  waking: boolean;
  /** Put a question in the box for the visitor to send or edit. */
  onPick: (question: string) => void;
};

/** Offer ways to start: a suggested question, or a starter question for any indexed part. */
export function ChatWelcome({ indexed, waking, onPick }: Props) {
  const documents = useDocuments();
  return (
    <div className="chat-welcome">
      <div className="chat-mark"><img src="/kicraft/kicraft-mark.svg" alt="" width="34" height="34" /></div>
      <h2>What are you designing?</h2>
      <p>Ask about a part or a circuit, then check the answer against the original datasheet.</p>
      {waking && <p className="waking-note" role="status">Waking the server. The first answer can take up to a minute.</p>}
      <div className="question-suggestions" aria-label="Suggested questions">
        {suggestedQuestions.map(({ part, label, question }) => <button key={label} type="button" onClick={() => onPick(question)}>
          <span className="suggestion-part">{part}</span>
          <span>{label}</span>
        </button>)}
      </div>
      <div className="indexed-parts">
        <h3>Indexed parts</h3>
        <ul>
          {indexed.map((id) => {
            const info = partInfo(id);
            return <li key={id}>
              <button type="button" title={info?.description} onClick={() => onPick(starterQuestion(id))}>
                <strong>{documentName(documents?.find((document) => document.id === id), id.toUpperCase())}</strong>
                {info && <span>{info.kind}</span>}
              </button>
            </li>;
          })}
        </ul>
      </div>
    </div>
  );
}
