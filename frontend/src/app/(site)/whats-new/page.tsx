/** A short public changelog, so visitors can see the project is moving. */

import Link from "next/link";
import { CircuitBackdrop } from "@/features/home/circuit-backdrop";
import { changelog } from "@/lib/changelog";
import { publicMetadata } from "@/lib/site";
import "@/features/library/library.css";
import "./whats-new.css";

export const metadata = publicMetadata("/whats-new", "What's new", "Recent changes to KiCraft, the PCB design copilot that answers from electronics datasheets.");

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** List each release, newest first, with what a visitor would notice. */
export default function WhatsNewPage() {
  return (
    <div className="backdrop-page">
      <CircuitBackdrop variant="burst" />
      <section className="library-page whats-new page-width">
        <header className="library-heading">
          <h1>What’s new</h1>
          <p>KiCraft is built in the open. These are the changes you would notice, newest first.</p>
          <Link className="button" href="/ask">Ask KiCraft <span aria-hidden="true">↗</span></Link>
        </header>
        <ol className="changelog">
          {changelog.map(({ date, title, changes }) => (
            <li key={`${date}-${title}`}>
              <time dateTime={date}>{dateFormat.format(new Date(date))}</time>
              <div>
                <h2>{title}</h2>
                <ul>{changes.map((change) => <li key={change}>{change}</li>)}</ul>
              </div>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
