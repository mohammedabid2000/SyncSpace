import { useRef } from "react";
import type { HTMLAttributes } from "react";

export interface TabDescriptor {
  id: string;
  label: string;
  /** Shown as quiet text after the label. */
  count?: number;
}

interface TabsProps {
  tabs: TabDescriptor[];
  /** Id of the selected tab. */
  value: string;
  onChange: (id: string) => void;
  /** Unique name used to build the aria ids. */
  idPrefix: string;
  className?: string;
}

// Accessible tabs (WAI-ARIA "tabs" pattern):
// - click a tab, or use ← → (and Home / End) to move between tabs
// - only the selected tab is reachable with Tab (tabIndex 0), the others are -1
export function Tabs({ tabs, value, onChange, idPrefix, className = "" }: TabsProps) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    const index = tabs.findIndex((tab) => tab.id === value);
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    let newIndex: number | null = null;
    if (step) newIndex = (index + step + tabs.length) % tabs.length;
    if (event.key === "Home") newIndex = 0;
    if (event.key === "End") newIndex = tabs.length - 1;
    if (newIndex === null) return;

    event.preventDefault();
    const id = tabs[newIndex].id;
    onChange(id);
    refs.current[id]?.focus();
  }

  return (
    <div role="tablist" onKeyDown={handleKeyDown} className={`flex border-b border-border ${className}`}>
      {tabs.map((tab) => {
        const selected = tab.id === value;
        return (
          <button
            key={tab.id}
            ref={(element) => {
              refs.current[tab.id] = element;
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-tab-${tab.id}`}
            aria-selected={selected}
            aria-controls={`${idPrefix}-panel-${tab.id}`}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
            className={`-mb-px flex h-11 items-center gap-1.5 border-b-2 px-3 text-sm font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-ring ${
              selected ? "border-primary text-secondary" : "border-transparent text-muted-foreground hover:text-secondary"
            }`}
          >
            {tab.label}
            {tab.count !== undefined && <span className="tabular-nums text-muted-foreground">{tab.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

interface TabPanelProps extends HTMLAttributes<HTMLDivElement> {
  idPrefix: string;
  id: string;
}

// The content of one tab. Linked to its tab button for screen readers.
export function TabPanel({ idPrefix, id, className = "", ...props }: TabPanelProps) {
  return (
    <div
      role="tabpanel"
      id={`${idPrefix}-panel-${id}`}
      aria-labelledby={`${idPrefix}-tab-${id}`}
      className={className}
      {...props}
    />
  );
}
