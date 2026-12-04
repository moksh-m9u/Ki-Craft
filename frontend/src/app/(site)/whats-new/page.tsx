/** A short public changelog, so visitors can see the project is moving. */

import Link from "next/link";
import { LitBackdrop } from "@/features/backdrop/lit-backdrop";
import { changelog } from "@/lib/content/changelog";
import { publicMetadata } from "@/lib/content/site";
import "./whats-new.css";

export const metadata = publicMetadata(
  "/whats-new",
  "What's new",
  "Recent changes to KiCraft, the PCB design copilot that answers from electronics datasheets.",
);

const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** List each release, newest first, with what a visitor would notice. */
export default function WhatsNewPage() {
  return (
    <LitBackdrop variant="chip">
      <section className="content-page whats-new page-width">
        <header className="page-heading">
          <h1>What’s new</h1>
          <p>KiCraft is built in the open. These are the changes you would notice, newest first.</p>
          <div className="page-actions">
            <Link className="button" href="/ask">Ask KiCraft <span aria-hidden="true">↗</span></Link>
            <Link className="button" href="/evaluation">How we test search <span aria-hidden="true">↗</span></Link>
          </div>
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
    </LitBackdrop>
  );
}
