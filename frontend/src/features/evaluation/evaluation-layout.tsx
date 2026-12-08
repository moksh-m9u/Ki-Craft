/** Shared reading layout for pages in KiCraft's evaluation area. */

"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Brand } from "@/components/brand";
import { useAppearance } from "@/lib/appearance";
import "./evaluation.css";

type ContentsGroup = {
  title: string;
  entries: { id: string; title: string; status?: string }[];
};

/** Render the evaluation top bar, responsive contents and active section. */
export function EvaluationLayout({
  title, groups, action, children,
}: {
  title: string;
  groups: ContentsGroup[];
  action: ReactNode;
  children: ReactNode;
}) {
  const [appearance] = useAppearance();
  const [selected, setSelected] = useState(groups[0]?.entries[0]?.id);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible[0]) setSelected(visible[0].target.id);
    }, { rootMargin: "-64px 0px -66% 0px" });
    main.current?.querySelectorAll(".doc-section").forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, []);

  const contents = groups.map((group) => (
    <section key={group.title}>
      <h2>{group.title}</h2>
      <ul>{group.entries.map((entry) => (
        <li key={entry.id}>
          <a href={`#${entry.id}`} aria-current={selected === entry.id ? "location" : undefined}>
            {entry.status && <span className="eval-dot" data-status={entry.status} aria-hidden="true" />}
            {entry.title}
          </a>
        </li>
      ))}</ul>
    </section>
  ));

  return (
    <div className="evaluation-docs" data-theme={appearance.theme} data-accent={appearance.accent}
      data-text-size={appearance.textSize}>
      <header className="doc-topbar">
        <div className="doc-topbar-identity">
          <Brand compact />
          <span className="doc-topbar-divider" aria-hidden="true">/</span>
          <span className="doc-topbar-title">{title}</span>
        </div>
        {action}
      </header>
      <div className="doc-layout">
        <nav className="doc-sidebar" aria-label="Contents">{contents}</nav>
        <main className="doc-main" id="main" tabIndex={-1} ref={main}>
          <article className="doc-article">
            <details className="doc-mobile-contents">
              <summary>Contents</summary>
              <nav aria-label="Contents">{contents}</nav>
            </details>
            {children}
          </article>
        </main>
      </div>
    </div>
  );
}
