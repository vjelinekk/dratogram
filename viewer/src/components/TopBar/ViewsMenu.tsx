import React from 'react';
import type { LayoutFile, ViewLayout } from '../../../../src/core/model/types.js';

export interface ViewsMenuProps {
    layout: LayoutFile;
    activeViewId: string;
    activeView: ViewLayout;
    pendingByView: Record<string, string[]>;
    activePendingNew: string[];
    isOpen: boolean;
    newViewLabel: string;
    renamingViewId: string | null;
    renameDraft: string;
    onToggleOpen: () => void;
    onClose: () => void;
    onSwitchView: (viewId: string) => void;
    onCreateView: (label: string) => void;
    onDuplicateView: (viewId: string) => void;
    onRenameView: (viewId: string, label: string) => void;
    onDeleteView: (viewId: string) => void;
    onRevealNewNodes: (viewId: string) => void;
    onChangeNewViewLabel: (value: string) => void;
    onStartRename: (viewId: string, currentLabel: string) => void;
    onChangeRenameDraft: (value: string) => void;
    onCancelRename: () => void;
}

function ViewRenameForm(props: {
    renameDraft: string;
    onChangeRenameDraft: (value: string) => void;
    onSaveRename: () => void;
    onCancelRename: () => void;
}): React.ReactElement {
    return (
        <form
            className="dg-view-rename-form"
            onSubmit={(e) => {
                e.preventDefault();
                props.onSaveRename();
            }}
        >
            <input
                type="text"
                className="dg-inline-input"
                value={props.renameDraft}
                autoFocus
                onChange={(e) => props.onChangeRenameDraft(e.target.value)}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        props.onCancelRename();
                    }
                }}
            />
            <button type="submit" className="dg-icon-mini-btn" title="Uložit">
                ✓
            </button>
        </form>
    );
}

function ViewRowItem(props: {
    viewId: string;
    view: ViewLayout;
    isActive: boolean;
    pendingCount: number;
    isRenaming: boolean;
    renameDraft: string;
    onSelect: () => void;
    onStartRename: () => void;
    onChangeRenameDraft: (value: string) => void;
    onSaveRename: () => void;
    onCancelRename: () => void;
    onDuplicate: () => void;
    onDelete: () => void;
}): React.ReactElement {
    const { viewId, view, isActive, pendingCount } = props;
    return (
        <div className={`dg-view-row${isActive ? ' is-active' : ''}`}>
            {props.isRenaming ? (
                <ViewRenameForm
                    renameDraft={props.renameDraft}
                    onChangeRenameDraft={props.onChangeRenameDraft}
                    onSaveRename={props.onSaveRename}
                    onCancelRename={props.onCancelRename}
                />
            ) : (
                <>
                    <button type="button" className="dg-view-select-btn" onClick={props.onSelect}>
                        <span className="dg-view-check" aria-hidden="true">
                            {isActive ? '✓' : ''}
                        </span>
                        <span className="dg-view-name">{view.label}</span>
                        {viewId === 'default' ? (
                            <span className="dg-badge-muted">výchozí</span>
                        ) : null}
                        {pendingCount > 0 ? (
                            <span className="dg-badge-new">+{pendingCount}</span>
                        ) : null}
                    </button>
                    <div className="dg-view-actions">
                        <button
                            type="button"
                            className="dg-icon-mini-btn"
                            title="Přejmenovat pohled"
                            aria-label={`Přejmenovat ${view.label}`}
                            onClick={props.onStartRename}
                        >
                            ✎
                        </button>
                        <button
                            type="button"
                            className="dg-icon-mini-btn"
                            title="Duplikovat pohled"
                            aria-label={`Duplikovat ${view.label}`}
                            onClick={props.onDuplicate}
                        >
                            ⧉
                        </button>
                        {viewId !== 'default' ? (
                            <button
                                type="button"
                                className="dg-icon-mini-btn is-danger"
                                title="Smazat pohled"
                                aria-label={`Smazat ${view.label}`}
                                onClick={props.onDelete}
                            >
                                ×
                            </button>
                        ) : null}
                    </div>
                </>
            )}
        </div>
    );
}

function ViewsPopover(props: ViewsMenuProps): React.ReactElement {
    const { layout, activeViewId, activePendingNew, newViewLabel } = props;

    const handleSubmitNewView = (e: React.FormEvent): void => {
        e.preventDefault();
        const trimmed = newViewLabel.trim();
        if (!trimmed) return;
        props.onCreateView(trimmed);
        props.onChangeNewViewLabel('');
    };

    const handleSaveRename = (viewId: string): void => {
        const trimmed = props.renameDraft.trim();
        if (trimmed) props.onRenameView(viewId, trimmed);
        props.onCancelRename();
    };

    return (
        <div className="dg-popover dg-views-popover" role="menu" aria-label="Pohledy">
            <div className="dg-popover-header">
                <span>Pohledy</span>
                <button
                    type="button"
                    className="dg-link-btn"
                    onClick={() => props.onDuplicateView(activeViewId)}
                >
                    Duplikovat aktuální
                </button>
            </div>

            {activePendingNew.length > 0 ? (
                <button
                    type="button"
                    className="dg-reveal-banner-btn"
                    onClick={() => props.onRevealNewNodes(activeViewId)}
                >
                    Zobrazit +{activePendingNew.length} nové uzly v tomto pohledu
                </button>
            ) : null}

            <div className="dg-views-list">
                {Object.entries(layout.views).map(([viewId, view]) => (
                    <ViewRowItem
                        key={viewId}
                        viewId={viewId}
                        view={view}
                        isActive={viewId === activeViewId}
                        pendingCount={props.pendingByView[viewId]?.length ?? 0}
                        isRenaming={props.renamingViewId === viewId}
                        renameDraft={props.renameDraft}
                        onSelect={() => {
                            props.onSwitchView(viewId);
                            props.onClose();
                        }}
                        onStartRename={() => props.onStartRename(viewId, view.label)}
                        onChangeRenameDraft={props.onChangeRenameDraft}
                        onSaveRename={() => handleSaveRename(viewId)}
                        onCancelRename={props.onCancelRename}
                        onDuplicate={() => props.onDuplicateView(viewId)}
                        onDelete={() => props.onDeleteView(viewId)}
                    />
                ))}
            </div>

            <form className="dg-new-view-form" onSubmit={handleSubmitNewView}>
                <input
                    type="text"
                    className="dg-inline-input"
                    placeholder="Název nového pohledu…"
                    value={newViewLabel}
                    onChange={(e) => props.onChangeNewViewLabel(e.target.value)}
                />
                <button
                    type="submit"
                    className="dg-tb-btn is-accent"
                    disabled={!newViewLabel.trim()}
                >
                    + Přidat
                </button>
            </form>
        </div>
    );
}

/** Views dropdown trigger, `+N nové` badge, inline rename/create forms, and view actions. */
export function ViewsMenu(props: ViewsMenuProps): React.ReactElement {
    return (
        <div className="dg-popover-anchor">
            <div className="dg-view-trigger-wrap">
                <button
                    type="button"
                    className={`dg-tb-btn${props.isOpen ? ' is-open' : ''}`}
                    onClick={props.onToggleOpen}
                    title={`Aktivní pohled: ${props.activeView.label}`}
                >
                    <svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                        <rect
                            x="2"
                            y="3"
                            width="12"
                            height="10"
                            rx="1.5"
                            stroke="currentColor"
                            strokeWidth="1.4"
                        />
                        <path d="M2 6.5h12" stroke="currentColor" strokeWidth="1.2" />
                    </svg>
                    <span className="dg-tb-value">{props.activeView.label}</span>
                    <span className="dg-chevron" aria-hidden="true">
                        ▾
                    </span>
                </button>
                {props.activePendingNew.length > 0 ? (
                    <button
                        type="button"
                        className="dg-new-nodes-badge"
                        title="Kliknutím zobrazíte nově přidané uzly v tomto pohledu"
                        onClick={() => props.onRevealNewNodes(props.activeViewId)}
                    >
                        +{props.activePendingNew.length} nové
                    </button>
                ) : null}
            </div>

            {props.isOpen ? <ViewsPopover {...props} /> : null}
        </div>
    );
}
