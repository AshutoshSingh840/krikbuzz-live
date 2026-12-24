import { useRef, type KeyboardEvent } from 'react';
import type { Tab } from '../hooks/useMatchCentre';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'feed', label: 'Commentary' },
  { id: 'chat', label: 'Chat' },
  { id: 'board', label: 'Leaders' },
  { id: 'ask', label: 'Ask' },
];

const MOVES: Record<string, (i: number) => number> = {
  ArrowRight: (i) => i + 1,
  ArrowLeft: (i) => i - 1,
  Home: () => 0,
  End: () => TABS.length - 1,
};

type Props = { active: Tab; unread: boolean; onSelect: (tab: Tab) => void };

export function Tabs({ active, unread, onSelect }: Props) {
  const buttons = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});

  const onKeyDown = (event: KeyboardEvent) => {
    const move = MOVES[event.key];
    if (!move) return;
    event.preventDefault();
    const index = TABS.findIndex((t) => t.id === active);
    const next = TABS[(move(index) + TABS.length) % TABS.length].id;
    onSelect(next);
    buttons.current[next]?.focus();
  };

  return (
    <nav className="tabs" aria-label="Match centre sections">
      <div role="tablist" id="tablist" onKeyDown={onKeyDown}>
        {TABS.map((tab) => (
          <button
            key={tab.id}
            ref={(el) => { buttons.current[tab.id] = el; }}
            role="tab"
            type="button"
            id={`tab-${tab.id}`}
            aria-controls={`panel-${tab.id}`}
            aria-selected={active === tab.id}
            tabIndex={active === tab.id ? 0 : -1}
            onClick={() => onSelect(tab.id)}
          >
            {tab.label}
            {tab.id === 'chat' && <span id="chat-unread" className="dot" hidden={!unread}></span>}
          </button>
        ))}
      </div>
    </nav>
  );
}
