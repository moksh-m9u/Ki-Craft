/** Server-rendered KiCraft product story with focused client interaction modules. */

import Link from "next/link";
import { Brand } from "@/components/brand";
import { BoardInspector } from "@/features/home/board-inspector";
import { CircuitBackdrop } from "@/features/home/circuit-backdrop";
import { DesignExample } from "@/features/home/design-example";
import { FeatureRail } from "@/features/home/feature-rail";
import { Wordmark } from "@/features/home/wordmark";
import { packageDimensionsQuestion, questionHref, suggestedQuestions } from "@/lib/questions";
import { documentHref, publicMetadata, siteDescription } from "@/lib/site";
import "@/features/home/home.css";
import "@/features/home/home-ending.css";

export const metadata = publicMetadata("/", "KiCraft | PCB Design Copilot for Datasheet Research", siteDescription);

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
          <a href="/kicraft/board-credits.md" className="hero-credit">Board model sources</a>
        </div>
      </BoardInspector>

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
              <p>Try a saved question in <Link href="/ask">Ask</Link>, or open one of the six indexed documents.</p>
              <ul className="corpus-list" aria-label="Indexed documents">
                {["lm2596", "lm317", "tlv1117", "lm555", "ne555", "AN699"].map((id) => (
                  <li key={id}><Link href={documentHref(id)} prefetch={false}>{id.toUpperCase()}</Link></li>
                ))}
              </ul>
              <Link href="/library" className="roadmap-link">Browse the library</Link>
            </article>
            <article>
              <h3>What’s next</h3>
              <p>PDF uploads come first. KiCad schematic review and PCB design assistance are longer-term goals.</p>
              <a href="https://github.com/moksh-m9u/Ki-Craft" className="roadmap-link">View the open-source project</a>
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
        </small>
      </footer>
    </>
  );
}
