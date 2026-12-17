import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useCopyFeedback } from '../../hooks/useCopyFeedback.js';
import { useGlobalShortcuts } from '../../hooks/useGlobalShortcuts.js';
import { useToast } from '../../hooks/useToast.js';
import { Canvas, type CanvasHandle } from '../Canvas/Canvas.js';
import { PageLightbox } from '../PageCard/PageLightbox.js';
import { SearchModal } from '../SearchModal/SearchModal.js';
import { TopBar } from '../TopBar/TopBar.js';
import { useLayoutActions } from './hooks/useLayoutActions.js';
import { useLayoutDocument } from './hooks/useLayoutDocument.js';

function DraftBanner(props: { onRestore: () => void; onDiscard: () => void }): React.ReactElement {
    return (
        <div className="dg-draft-banner" role="status">
            <span>Máš neuložené lokální úpravy</span>
            <div className="dg-draft-actions">
                <button type="button" className="dg-draft-btn is-primary" onClick={props.onRestore}>
                    Obnovit
                </button>
                <button type="button" className="dg-draft-btn" onClick={props.onDiscard}>
                    Zahodit
                </button>
            </div>
        </div>
    );
}

/** Root viewer composition connecting layout document state, toolbar, canvas, and modals. */
export function App(): React.ReactElement {
    const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
    const [focusTarget, setFocusTarget] = useState<{ id: string; nonce: number } | null>(null);
    const [fitNonce, setFitNonce] = useState(0);
    const [lightboxPageId, setLightboxPageId] = useState<string | null>(null);
    const [searchOpen, setSearchOpen] = useState(false);

    const canvasRef = useRef<CanvasHandle | null>(null);
    const { statusMessage, showToast } = useToast();
    const { copiedKey, copyText } = useCopyFeedback(showToast);
    const clearSelection = useCallback(() => setSelectedNodeId(null), []);

    const doc = useLayoutDocument({ showToast, onClearSelection: clearSelection });
    const actions = useLayoutActions({
        doc,
        canvasRef,
        showToast,
        setSelectedNodeId,
        setFocusTarget,
        setFitNonce,
    });

    const { handleExportLayout } = actions;

    const handleGlobalKey = useCallback(
        (e: KeyboardEvent) => {
            if (!(e.metaKey || e.ctrlKey)) return;
            const key = e.key.toLowerCase();
            if (key === 'k') {
                e.preventDefault();
                setLightboxPageId(null);
                setSearchOpen((prev) => !prev);
            } else if (key === 's') {
                e.preventDefault();
                void handleExportLayout('download');
            }
        },
        [handleExportLayout],
    );
    useGlobalShortcuts(handleGlobalKey);

    const lightboxPage = useMemo(
        () =>
            lightboxPageId
                ? (doc.payload.diagram.pages.find((p) => p.id === lightboxPageId) ?? null)
                : null,
        [lightboxPageId, doc.payload.diagram.pages],
    );

    return (
        <div className="dg-app" data-theme={doc.layout.darkMode ? 'dark' : 'light'}>
            <TopBar
                diagram={doc.payload.diagram}
                layout={doc.layout}
                activeViewId={doc.activeViewId}
                activeView={doc.activeView}
                newNodesByView={doc.newNodesByView}
                isDirty={doc.isDirty}
                isAutoLayoutRunning={actions.isAutoLayoutRunning}
                canUseFsaa={doc.canUseFsaa}
                statusMessage={statusMessage}
                onOpenSearch={() => setSearchOpen(true)}
                {...actions.topBarHandlers}
            />
            {doc.pendingDraft ? (
                <DraftBanner
                    onRestore={() => void doc.handleRestoreDraft()}
                    onDiscard={doc.handleDiscardDraft}
                />
            ) : null}
            <Canvas
                ref={canvasRef}
                diagram={doc.payload.diagram}
                view={doc.activeView}
                darkMode={doc.layout.darkMode}
                showGrid={doc.layout.showGrid}
                showLayers={doc.layout.showLayers !== false}
                assets={doc.payload.assets}
                selectedNodeId={selectedNodeId}
                onSelectNode={setSelectedNodeId}
                focusNodeId={focusTarget?.id}
                focusNonce={focusTarget?.nonce}
                fitNonce={fitNonce}
                copiedKey={copiedKey}
                onCopyText={copyText}
                onOpenPageLightbox={(pageId) => setLightboxPageId(pageId)}
                {...actions.canvasHandlers}
            />
            <PageLightbox
                page={lightboxPage}
                asset={lightboxPage ? doc.payload.assets[lightboxPage.id] : undefined}
                darkMode={doc.layout.darkMode}
                onClose={() => setLightboxPageId(null)}
            />
            <SearchModal
                open={searchOpen}
                diagram={doc.payload.diagram}
                hiddenNodes={doc.activeView.hiddenNodes}
                darkMode={doc.layout.darkMode}
                onClose={() => setSearchOpen(false)}
                onSelectTarget={actions.handleSelectSearchTarget}
            />
        </div>
    );
}
