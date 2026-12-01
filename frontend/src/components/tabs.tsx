/** Accessible tabs shared by the live evidence viewer and the homepage example. */

"use client";

import { useId, type KeyboardEvent, type ReactNode } from "react";
import "./tabs.css";

type Tab<Key extends string> = { id: Key; label: string };

type Props<Key extends string> = {
  label: string;
  tabs: Tab<Key>[];
  active: Key;
  onChange: (tab: Key) => void;
  children: ReactNode;
};

/** Set the active panel with pointer or standard tablist keyboard navigation. */
export function Tabs<Key extends string>({ label, tabs, active, onChange, children }: Props<Key>) {
  const id = useId();
  function handleKey(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    const last = tabs.length - 1;
    const positions: Record<string, number> = {
      ArrowLeft: (index + last) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: last,
    };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    const next = tabs[positions[event.key]].id;
    onChange(next);
    document.getElementById(`${id}-tab-${next}`)?.focus();
  }

  return (
    <>
      <div className="tabs" role="tablist" aria-label={label}>
        {tabs.map((tab, index) => (
          <button
            type="button"
            id={`${id}-tab-${tab.id}`}
            aria-controls={`${id}-panel-${tab.id}`}
            role="tab"
            aria-selected={tab.id === active}
            tabIndex={tab.id === active ? 0 : -1}
            key={tab.id}
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => handleKey(event, index)}
          >{tab.label}</button>
        ))}
      </div>
      {tabs.map(({ id: tab }) => (
        <div
          className="tab-panel"
          id={`${id}-panel-${tab}`}
          role="tabpanel"
          aria-labelledby={`${id}-tab-${tab}`}
          hidden={active !== tab}
          tabIndex={active === tab ? 0 : -1}
          key={tab}
        >{active === tab && children}</div>
      ))}
    </>
  );
}
