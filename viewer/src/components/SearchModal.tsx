import React, { useEffect, useMemo, useRef, useState } from 'react';
import { resolveHeaderColor } from '../../../src/core/model/status.js';
import type { Diagram } from '../../../src/core/model/types.js';

export interface SearchModalProps {
  open: boolean;
  diagram: Diagram;
  hiddenNodes: string[];
  darkMode: boolean;
  onClose: () => void;
  onSelectTarget: (targetId: string, isHiddenNode: boolean) => void;
}

interface SearchEntry {
  id: string;
  kind: 'class' | 'page' | 'note';
  kindLabel: string;
  title: string;
  subtitle: string;
  color: string;
  hidden: boolean;
  searchFolded: string;
}

function foldForSearch(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export function SearchModal(props: SearchModalProps): React.ReactElement | null {
  const { open, diagram, hiddenNodes, darkMode, onClose, onSelectTarget } = props;
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const hiddenSet = useMemo(() => new Set(hiddenNodes), [hiddenNodes]);

  const entries = useMemo<SearchEntry[]>(() => {
    const out: SearchEntry[] = [];

    for (const cls of diagram.classes) {
      const subtitle = cls.file ?? cls.namespace ?? cls.id;
      const methodsText = cls.methods.map((m) => m.name).join(' ');
      out.push({
        id: cls.id,
        kind: 'class',
        kindLabel: cls.kind ?? 'class',
        title: cls.title,
        subtitle,
        color: resolveHeaderColor(cls.status, cls.color, darkMode),
        hidden: hiddenSet.has(cls.id),
        searchFolded: foldForSearch(
          `${cls.title} ${cls.id} ${subtitle} ${cls.kind ?? ''} ${methodsText}`,
        ),
      });
    }

    for (const page of diagram.pages) {
      const subtitle = page.route ?? page.id;
      out.push({
        id: page.id,
        kind: 'page',
        kindLabel: page.viewport,
        title: page.title,
        subtitle,
        color: resolveHeaderColor(page.status, page.color, darkMode),
        hidden: hiddenSet.has(page.id),
        searchFolded: foldForSearch(`${page.title} ${page.id} ${subtitle}`),
      });
    }

    for (const note of diagram.notes) {
      const title = note.title ?? note.id;
      out.push({
        id: note.id,
        kind: 'note',
        kindLabel: 'poznámka',
        title,
        subtitle: note.content.slice(0, 64).replace(/\s+/g, ' '),
        color: '#D97706',
        hidden: false,
        searchFolded: foldForSearch(`${title} ${note.id} ${note.content}`),
      });
    }

    return out;
  }, [diagram.classes, diagram.pages, diagram.notes, darkMode, hiddenSet]);

  const filtered = useMemo(() => {
    const q = foldForSearch(query.trim());
    if (!q) {
      return entries;
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    return entries.filter((entry) =>
      tokens.every((token) => entry.searchFolded.includes(token)),
    );
  }, [entries, query]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const id = requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [open]);

  useEffect(() => {
    setActiveIndex((prev) =>
      filtered.length === 0 ? 0 : Math.min(prev, filtered.length - 1),
    );
  }, [filtered.length]);

  useEffect(() => {
    if (!open) return undefined;

    const handleKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const container = listRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  if (!open) {
    return null;
  }

  const pickEntry = (entry: SearchEntry): void => {
    onSelectTarget(entry.id, entry.hidden);
    onClose();
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % filtered.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (filtered.length > 0) {
        setActiveIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[activeIndex];
      if (target) {
        pickEntry(target);
      }
    }
  };

  return (
    <div className="dg-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="dg-search-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Hledat v diagramu"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="dg-search-input-row">
          <svg
            width="15"
            height="15"
            viewBox="0 0 16 16"
            fill="none"
            className="dg-search-icon"
            aria-hidden="true"
          >
            <circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.5" />
            <path d="m10.5 10.5 3 3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            type="text"
            className="dg-search-input"
            placeholder="Hledat třídu, metodu, stránku nebo poznámku…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
          />
          <kbd className="dg-kbd">Esc</kbd>
        </div>

        <div ref={listRef} className="dg-search-results">
          {filtered.length === 0 ? (
            <div className="dg-search-empty">Žádná položka neodpovídá hledání.</div>
          ) : (
            filtered.map((entry, idx) => {
              const isActive = idx === activeIndex;
              return (
                <button
                  key={`${entry.kind}:${entry.id}`}
                  type="button"
                  className={`dg-search-item${isActive ? ' is-active' : ''}`}
                  data-active={isActive ? 'true' : undefined}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => pickEntry(entry)}
                >
                  <span
                    className="dg-status-dot"
                    style={{ backgroundColor: entry.color }}
                    aria-hidden="true"
                  />
                  <span className="dg-search-item-main">
                    <span className="dg-search-item-title">{entry.title}</span>
                    <span className="dg-search-item-sub">{entry.subtitle}</span>
                  </span>
                  <span className="dg-search-item-tags">
                    {entry.hidden ? (
                      <span className="dg-badge-muted">Skrytý</span>
                    ) : null}
                    <span className="dg-badge-kind">{entry.kindLabel}</span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
