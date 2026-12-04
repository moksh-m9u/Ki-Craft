/** What changed in KiCraft that a visitor would notice, newest first. Add an entry when a change ships. */

type ChangelogEntry = {
  /** ISO date the change went live. */
  date: string;
  title: string;
  changes: string[];
};

export const changelog: ChangelogEntry[] = [
  {
    date: "2026-12-03", title: "Try it before you sign in",
    changes: [
      "Ask two questions without an account; after that, sign in with Google to keep asking.",
      "Signed in, a small meter beside the question box shows how much of today's answers you have left and when they come back.",
      "Search now combines meaning and exact words for every question.",
    ],
  },
  {
    date: "2026-12-02", title: "How we test search",
    changes: [
      "A new Evaluation page explains every search and answering approach we tried on 82 datasheet questions, with a worked " +
            "example and its score.",
      "It shows why hybrid search, which combines meaning and exact words, finds the evidence for 89% of questions " +
            "against 63% for today's search.",
    ],
  },
  {
    date: "2026-11-30", title: "Faster to check, harder to misread",
    changes: [
      "Hover a citation such as [C1] to read its passage without leaving the answer.",
      "Each answer opens with the documents it draws on, and offers two follow-up questions.",
      "Copy an answer with its sources, or copy a link to the question.",
      "Ask warns you when a part you name is not in the library yet, and links a datasheet request.",
      "When the model is busy, the answer says so in plain words and offers Retry.",
      "Keyboard shortcuts: / to focus the question box, Esc to stop, Ctrl or Cmd + Shift + O for a new chat.",
      "The library describes each part, with a starter question for it.",
      "A new What's new page, a Who it's for section on the homepage, and a darker design for the library.",
      "Each part's library page now has its own title and description, so searches for the part can find it.",
    ],
  },
  {
    date: "2026-11-30", title: "A new KiCraft website",
    changes: [
      "The Ask workspace, the datasheet library and this site now run as one web app.",
      "The homepage explains how every answer is checked and lists the current limits.",
    ],
  },
  {
    date: "2026-11-24", title: "A new database behind every answer",
    changes: [
      "Search moved to Postgres with pgvector. Before the switch, the old and new search returned the same top passages " +
            "for all 76 test questions.",
    ],
  },
  {
    date: "2026-11-19", title: "Citations checked in code",
    changes: [
      "Every [C1] and [IMG1] in an answer is matched against what was sent to the model, and labels that match nothing are flagged.",
      "Sources appear as soon as they are found, before the model starts writing.",
    ],
  },
  {
    date: "2026-11-16", title: "More careful answers",
    changes: [
      "Answers keep units and test conditions, and no longer mix values from different datasheets.",
      "The original datasheet text is sent with each passage, not only its summary.",
      "Every document was summarized again with a cleaner reading of its pages.",
    ],
  },
  {
    date: "2026-11-14", title: "The LM555 datasheet",
    changes: [
      "The LM555 timer datasheet joined the library. A data error had stored a second copy of the TLV1117 in its place.",
    ],
  },
];
