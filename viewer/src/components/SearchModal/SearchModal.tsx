import React from 'react';
import type { Diagram } from '../../../../src/core/model/types.js';
import { useSearchModal } from './hooks/useSearchModal.js';

export interface SearchModalProps {
    open: boolean;
    diagram: Diagram;
    hiddenNodes: string[];
    darkMode: boolean;
    onClose: () => void;
    onSelectTarget: (targetId: string, isHiddenNode: boolean) => void;
}

function SearchModalDialog(props: SearchModalProps): React.ReactElement {
    const { onClose } = props;
    const {
        query,
        activeIndex,
        setActiveIndex,
        filtered,
        inputRef,
        listRef,
        pickEntry,
        handleQueryChange,
        handleInputKeyDown,
    } = useSearchModal(props);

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
                        <path
                            d="m10.5 10.5 3 3"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                        />
                    </svg>
                    <input
                        ref={inputRef}
                        type="text"
                        className="dg-search-input"
                        placeholder="Hledat třídu, metodu, stránku nebo poznámku…"
                        value={query}
                        onChange={(e) => handleQueryChange(e.target.value)}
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

/** Command-palette modal for searching and jumping to classes, pages, and notes. */
export function SearchModal(props: SearchModalProps): React.ReactElement | null {
    if (!props.open) {
        return null;
    }
    return <SearchModalDialog {...props} />;
}
