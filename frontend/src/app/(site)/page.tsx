/** Server-rendered KiCraft product story with focused client interaction modules. */

import Link from "next/link";
import { Brand } from "@/components/brand";
import { BoardInspector } from "@/features/home/board-inspector";
import { CircuitBackdrop } from "@/features/home/circuit-backdrop";
import { DesignExample } from "@/features/home/design-example";
import { FeatureRail } from "@/features/home/feature-rail";
import { LibraryList } from "@/features/home/library-list";
import { Wordmark } from "@/features/home/wordmark";
import { datasheetRequestHref, packageDimensionsQuestion, questionHref, suggestedQuestions } from "@/lib/questions";
import { publicMetadata, repositoryUrl, siteDescription } from "@/lib/site";
import "@/features/home/home.css";
import "@/features/home/home-ending.css";

export const metadata = publicMetadata("/", "KiCraft | PCB Design Copilot for Datasheet Research", siteDescription);

const audiences = [
  {
    who: "Students", title: "Learning to read datasheets",
    text: "You know what the part does, but its datasheet runs to dozens of pages. Ask in plain words and see the exact passage, table, or figure the answer came from.",
    question: "How do I choose the two resistors that set a 5 V output on the LM317?",
  },
  {
    who: "Engineers", title: "Checking a value in a design review",
    text: "You need one number with its test conditions, and you need to trust it. Every value comes with its source, so you can check it before it goes on the schematic.",
    question: "What is the TLV1117 dropout voltage at its maximum output current?",
  },
];

const answerChecks = [
  {
    step: "01", title: "Find the passages",
    text: "Your question is matched against every indexed datasheet. The five closest sections go to the model with their original text, tables, and up to three figures.",
  },
  {
    step: "02", title: "Answer from them only",
    text: "The model may use only those sections. It keeps units and test conditions, never mixes values from two documents, and says so when the datasheets do not state it.",
  },
  {
    step: "03", title: "Check every citation",
    text: "Code, not the model, matches each [C1] and [IMG1] against what was actually sent. A label that matches nothing is flagged in the answer for you to see.",
  },
];

const featureExamples = [
  {
    part: "LM555", type: "Characteristic curve", name: "Read a load curve",
    description: "Check how high output voltage changes with source current and temperature.",
    image: "/kicraft/lm555-characteristic-3.jpg", alt: "LM555 high-output voltage drop versus source current at three temperatures",
    link: questionHref(suggestedQuestions[1].question), action: "Ask about this curve",
  },
  {
    part: "LM2596", type: "Layout drawing", name: "Review a layout",
    description: "Find the traces that the manufacturer calls out around a switching regulator.",
    image: "/kicraft/lm2596-layout-example.jpg", alt: "Texas Instruments fixed-output LM2596 application drawing with short traces identified",
    link: questionHref("What traces and component placements does the LM2596 datasheet call out for the fixed-output layout?"), action: "Ask about this layout",
  },
  {
    part: "LM2596", type: "Package table", name: "Check the package size",
    description: "Compare nominal body sizes before choosing a footprint.",
    link: questionHref(packageDimensionsQuestion), action: "Ask about these packages",
  },
  {
    part: "Library", type: "Indexed documents", name: "Look up another part",
    description: "Open a datasheet by part number and browse its summaries, original text, figures, and tables.",
    image: "/kicraft/pcb-macro-photo.jpg", alt: "Close-up photograph of a populated blue circuit board by Lenharth Systems",
    link: "/library", action: "Browse the library", photo: true,
  },
];

/** Show what KiCraft answers, how to verify it, and where to try it. */
export default function HomePage() {
  return (
    <>
      <BoardInspector>
        <div className="hero-copy">
          <h1>What does the datasheet say?</h1>
          <p>Ask KiCraft about a part while you design your PCB. Check the answer against the original datasheet passage, figure, or table.</p>
          <div className="hero-actions">
            <Link href="/ask" className="button primary">Ask KiCraft</Link>
            <a href="#how-it-works" className="button">Explore examples</a>
          </div>
        </div>
      </BoardInspector>

      <section className="home-audience" aria-labelledby="audience-title">
        <div className="page-width">
          <div className="audience-head">
            <h2 id="audience-title">Who it’s for</h2>
            <p>Anyone who has to get a number out of a datasheet and needs it to be right.</p>
          </div>
          <ul className="audience-cards">
            {audiences.map(({ who, title, text, question }) => (
              <li key={who}>
                <p className="audience-who">{who}</p>
                <h3>{title}</h3>
                <p>{text}</p>
                <Link href={questionHref(question)} prefetch={false} className="audience-question">
                  <span>Try</span> “{question}”
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="home-story" id="how-it-works" aria-labelledby="design-example-title">
        <CircuitBackdrop />
        <div className="page-width">
          <div className="story-copy">
            <h2 id="design-example-title">Try a datasheet question</h2>
            <p>Pick a worked example to see what the answer draws from. Open any question in Ask to change the conditions or run it yourself.</p>
          </div>
          <DesignExample />
        </div>
      </section>

      <section className="home-checks" aria-labelledby="checks-title">
        <div className="page-width">
          <div className="story-copy">
            <h2 id="checks-title">How every answer is checked</h2>
            <p>A datasheet answer is only useful if you can trace it. KiCraft shows where each statement came from, and tells you when it cannot.</p>
          </div>
          <ol className="check-steps">
            {answerChecks.map(({ step, title, text }) => (
              <li key={step}>
                <span className="check-step">{step}</span>
                <h3>{title}</h3>
                <p>{text}</p>
              </li>
            ))}
          </ol>
          <figure className="check-sample">
            <p>
              The LM317 reference voltage is 1.25 V typical <span className="check-tag">C1</span>,
              between 1.2 V and 1.3 V over the full temperature range <span className="check-tag">C2</span>.
              Its noise is 0.003 % of the output <span className="check-tag" data-unknown>C9</span>
            </p>
            <figcaption><span className="check-tag">C1</span> opens the source passage. <span className="check-tag" data-unknown>C9</span> was never sent to the model, so it is marked unmatched.</figcaption>
          </figure>
        </div>
      </section>

      <FeatureRail>
        <ul className="feature-track">
          {featureExamples.map(({ part, type, name, description, image, alt, link, action, photo }) => (
            <li className="feature-card" key={name}>
              <header><strong>{part}</strong><span>{type}</span></header>
              <div className="feature-visual" data-photo={photo || undefined}>
                {image ? <img src={image} alt={alt} loading="lazy" decoding="async" /> : (
                  <dl className="feature-packages" aria-label="Nominal body dimensions">
                    <div><dt>TO-220</dt><dd>14.986 × 10.16 mm</dd></div>
                    <div><dt>TO-263</dt><dd>10.10 × 8.89 mm</dd></div>
                  </dl>
                )}
              </div>
              <div className="feature-copy">
                <h3>{name}</h3>
                <p>{description}</p>
                <Link href={link} prefetch={false}>{action}</Link>
              </div>
            </li>
          ))}
        </ul>
      </FeatureRail>

      <section className="home-roadmap" aria-labelledby="roadmap-title">
        <CircuitBackdrop variant="fanout" />
        <div className="ending-width">
          <h2 id="roadmap-title">KiCraft today</h2>
          <div className="roadmap-phases">
            <article>
              <h3>Ask or browse</h3>
              <LibraryList />
              <Link href="/library" className="roadmap-link">Browse the library</Link>
              <p className="request-part">Need a part that is not here? <a href={datasheetRequestHref()}>Request a datasheet</a></p>
            </article>
            <article>
              <h3>What’s next</h3>
              <p>PDF uploads come first. KiCad schematic review and PCB design assistance are longer-term goals.</p>
              <a href={repositoryUrl} className="roadmap-link">View the open-source project</a>
              <Link href="/whats-new" className="roadmap-link">See what’s new</Link>
            </article>
            <article>
              <h3>Current limits</h3>
              <ul className="limits-list">
                <li>Answers come only from the indexed documents, not from the web.</li>
                <li>You cannot upload your own PDF yet.</li>
                <li>Each question stands alone, so name the part again in a follow-up.</li>
                <li>The server sleeps when idle, so the first answer can take up to a minute.</li>
              </ul>
            </article>
          </div>
        </div>
      </section>

      <Wordmark />
      <footer className="home-credits">
        <Brand />
        <span>Open-source tools for learning PCB design.</span>
        <small>
          <a href="https://github.com/adafruit/Adafruit-Feather-RP2040-PCB">Board by Adafruit Industries</a>
          {" · "}<a href="https://www.kicad.org/libraries/license/">Component models by KiCad contributors</a>
          {" · "}<a href="https://isorepublic.com/photo/circuit-board-computer-chip/">PCB photo by Lenharth Systems</a>
          {" · "}<a href="/kicraft/board-credits.md">Board model sources</a>
          {" · "}<Link href="/whats-new">What’s new</Link>
        </small>
      </footer>
    </>
  );
}
