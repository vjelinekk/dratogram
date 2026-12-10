import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Diagram } from '../../../../../src/core/model/types.js';
import { useGlobalShortcuts } from '../../../hooks/useGlobalShortcuts.js';
import {
  type SearchEntry,
  buildSearchEntries,
  filterSearchEntries,
} from '../../../state/search.js';

export interface UseSearchModalParams {
  open: boolean;
  diagram: Diagram;
  hiddenNodes: string[];
  darkMode: boolean;
  onClose: () => void;
  onSelectTarget: (targetId: string, isHiddenNode: boolean) => void;
}

/** State, filtering, keyboard navigation, and focus management for SearchModal. */
export function useSearchModal(params: UseSearchModalParams) {
  const { open, diagram, hiddenNodes, darkMode, onClose, onSelectTarget } = params;
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const entries = useMemo(
    () => buildSearchEntries(diagram, hiddenNodes, darkMode),
    [diagram, hiddenNodes, darkMode],
  );
  const filtered = useMemo(() => filterSearchEntries(entries, query), [entries, query]);

  useEffect(() => {
    if (!open) return undefined;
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

  const handleEscape = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    },
    [onClose],
  );
  useGlobalShortcuts(handleEscape, { enabled: open, capture: true });

  useEffect(() => {
    if (!open) return;
    const container = listRef.current;
    if (!container) return;
    const activeEl = container.querySelector<HTMLElement>('[data-active="true"]');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  const pickEntry = useCallback(
    (entry: SearchEntry) => {
      onSelectTarget(entry.id, entry.hidden);
      onClose();
    },
    [onSelectTarget, onClose],
  );

  const handleQueryChange = useCallback((nextQuery: string) => {
    setQuery(nextQuery);
    setActiveIndex(0);
  }, []);

  const handleInputKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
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
    },
    [filtered, activeIndex, pickEntry],
  );

  return {
    query,
    activeIndex,
    setActiveIndex,
    filtered,
    inputRef,
    listRef,
    pickEntry,
    handleQueryChange,
    handleInputKeyDown,
  };
}
