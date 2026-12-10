import React, { useMemo } from 'react';
import type {
    DetailLevel,
    Diagram,
    EdgeMode,
    LayoutFile,
    ViewLayout,
} from '../../../../src/core/model/types.js';
import { ExportMenu } from './ExportMenu.js';
import { ViewsMenu } from './ViewsMenu.js';
import { VisibilityMenu, hasAnyLayerMembers } from './VisibilityMenu.js';
import { useTopBarMenus } from './hooks/useTopBarMenus.js';

export interface TopBarProps {
    diagram: Diagram;
    layout: LayoutFile;
    activeViewId: string;
    activeView: ViewLayout;
    newNodesByView: Record<string, string[]>;
    isDirty: boolean;
    isAutoLayoutRunning: boolean;
    canUseFsaa: boolean;
    statusMessage: string | null;
    onSwitchView: (viewId: string) => void;
    onCreateView: (label: string) => void;
    onDuplicateView: (viewId: string) => void;
    onRenameView: (viewId: string, label: string) => void;
    onDeleteView: (viewId: string) => void;
    onRevealNewNodes: (viewId: string) => void;
    onToggleNodeVisibility: (nodeId: string) => void;
    onSetNodesVisibility: (nodeIds: string[], visible: boolean) => void;
    onChangeDetailLevel: (detailLevel: DetailLevel) => void;
    onChangeEdgeMode: (edgeMode: EdgeMode) => void;
    onOpenSearch: () => void;
    onToggleGrid: () => void;
    onToggleLayers?: () => void;
    onToggleTheme: () => void;
    onRunAutoLayout: () => void;
    onExportLayout: (mode: 'download' | 'copy' | 'fsaa') => void;
    onImportLayoutFile: (file: File) => void;
}

function computePendingByView(
    views: Record<string, ViewLayout>,
    newNodesByView: Record<string, string[]>,
): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const [viewId, view] of Object.entries(views)) {
        const tracked = newNodesByView[viewId];
        if (!tracked || tracked.length === 0) continue;
        const viewHidden = new Set(view.hiddenNodes);
        const pending = tracked.filter((id) => viewHidden.has(id));
        if (pending.length > 0) out[viewId] = pending;
    }
    return out;
}

function TopBarCenterControls(props: {
    diagramKind: Diagram['kind'];
    detailLevel: DetailLevel;
    edgeMode: EdgeMode;
    onChangeDetailLevel: (detailLevel: DetailLevel) => void;
    onChangeEdgeMode: (edgeMode: EdgeMode) => void;
}): React.ReactElement {
    const { diagramKind, detailLevel, edgeMode, onChangeDetailLevel, onChangeEdgeMode } = props;
    const detailOptions: Array<{ value: DetailLevel; label: string; title: string }> =
        diagramKind === 'classes'
            ? [
                  {
                      value: 'all',
                      label: 'Vše',
                      title: 'Hlavička, vlastnosti a plné signatury metod',
                  },
                  { value: 'methods', label: 'Metody', title: 'Hlavička a názvy metod' },
                  { value: 'classes', label: 'Třídy', title: 'Pouze hlavičky tříd' },
              ]
            : [
                  { value: 'classes', label: '0.75×', title: 'Kompaktní náhledy stránek (210 px)' },
                  { value: 'all', label: '1×', title: 'Výchozí velikost náhledů (280 px)' },
                  { value: 'methods', label: '1.4×', title: 'Zvětšené náhledy stránek (392 px)' },
              ];
    const edgeOptions: Array<{ value: EdgeMode; label: string; title: string }> = [
        { value: 'all', label: 'Vše', title: 'Zobrazit všechny vazby' },
        {
            value: 'focus',
            label: 'Fokus',
            title: 'Zobrazit jen vazby vybraného nebo najetého uzlu',
        },
        { value: 'none', label: 'Skrýt', title: 'Skrýt všechny vazby' },
    ];

    return (
        <div className="dg-topbar-group dg-topbar-center">
            <div
                className="dg-seg-group"
                role="group"
                aria-label={diagramKind === 'classes' ? 'Úroveň detailu' : 'Měřítko karet'}
            >
                <span className="dg-seg-prefix">
                    {diagramKind === 'classes' ? 'Detail' : 'Měřítko'}
                </span>
                {detailOptions.map((opt) => (
                    <button
                        key={opt.value}
                        type="button"
                        className={`dg-seg-btn${detailLevel === opt.value ? ' is-active' : ''}`}
                        title={opt.title}
                        onClick={() => onChangeDetailLevel(opt.value)}
                    >
                        {opt.label}
                    </button>
                ))}
            </div>

            <div className="dg-seg-group" role="group" aria-label="Režim hran">
                <span className="dg-seg-prefix">Hrany</span>
                {edgeOptions.map((opt) => (
                    <button
                        key={opt.value}
                        type="button"
                        className={`dg-seg-btn${edgeMode === opt.value ? ' is-active' : ''}`}
                        title={opt.title}
                        onClick={() => onChangeEdgeMode(opt.value)}
                    >
                        {opt.label}
                    </button>
                ))}
            </div>
        </div>
    );
}

function TopBarRightActions(props: {
    layout: LayoutFile;
    hasLayers: boolean;
    isDirty: boolean;
    isAutoLayoutRunning: boolean;
    canUseFsaa: boolean;
    statusMessage: string | null;
    openExport: boolean;
    fileInputRef: React.RefObject<HTMLInputElement | null>;
    onOpenSearch: () => void;
    onToggleLayers?: () => void;
    onToggleGrid: () => void;
    onToggleTheme: () => void;
    onRunAutoLayout: () => void;
    onToggleExport: () => void;
    onCloseMenus: () => void;
    onExportLayout: (mode: 'download' | 'copy' | 'fsaa') => void;
    onImportLayoutFile: (file: File) => void;
}): React.ReactElement {
    const { layout, hasLayers, isAutoLayoutRunning, statusMessage } = props;
    return (
        <div className="dg-topbar-group dg-topbar-right">
            {statusMessage ? (
                <span className="dg-status-toast" role="status">
                    {statusMessage}
                </span>
            ) : null}
            <button
                type="button"
                className="dg-tb-btn"
                onClick={props.onOpenSearch}
                title="Hledat v diagramu (Cmd/Ctrl+K)"
            >
                <span>Hledat</span>
                <kbd className="dg-kbd">⌘K</kbd>
            </button>
            {hasLayers && props.onToggleLayers ? (
                <button
                    type="button"
                    className={`dg-tb-btn${layout.showLayers !== false ? ' is-active' : ''}`}
                    onClick={props.onToggleLayers}
                    title={
                        layout.showLayers !== false ? 'Skrýt pruhy vrstev' : 'Zobrazit pruhy vrstev'
                    }
                >
                    Vrstvy
                </button>
            ) : null}
            <button
                type="button"
                className={`dg-tb-btn dg-tb-icon-btn${layout.showGrid ? ' is-active' : ''}`}
                onClick={props.onToggleGrid}
                title={layout.showGrid ? 'Skrýt mřížku' : 'Zobrazit mřížku'}
                aria-label="Přepnout mřížku"
            >
                <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <circle cx="4" cy="4" r="1.2" fill="currentColor" />
                    <circle cx="8" cy="4" r="1.2" fill="currentColor" />
                    <circle cx="12" cy="4" r="1.2" fill="currentColor" />
                    <circle cx="4" cy="8" r="1.2" fill="currentColor" />
                    <circle cx="8" cy="8" r="1.2" fill="currentColor" />
                    <circle cx="12" cy="8" r="1.2" fill="currentColor" />
                    <circle cx="4" cy="12" r="1.2" fill="currentColor" />
                    <circle cx="8" cy="12" r="1.2" fill="currentColor" />
                    <circle cx="12" cy="12" r="1.2" fill="currentColor" />
                </svg>
            </button>
            <button
                type="button"
                className="dg-tb-btn dg-tb-icon-btn"
                onClick={props.onToggleTheme}
                title={layout.darkMode ? 'Přepnout na světlý motiv' : 'Přepnout na tmavý motiv'}
                aria-label={
                    layout.darkMode ? 'Přepnout na světlý motiv' : 'Přepnout na tmavý motiv'
                }
            >
                {layout.darkMode ? '☀' : '☾'}
            </button>
            <button
                type="button"
                className="dg-tb-btn"
                disabled={isAutoLayoutRunning}
                onClick={props.onRunAutoLayout}
                title="Přepočítat rozložení aktivního pohledu pomocí ELK.js"
            >
                {isAutoLayoutRunning ? 'Rozkládám…' : 'Auto-layout'}
            </button>
            <ExportMenu
                isDirty={props.isDirty}
                canUseFsaa={props.canUseFsaa}
                isOpen={props.openExport}
                fileInputRef={props.fileInputRef}
                onToggleOpen={props.onToggleExport}
                onClose={props.onCloseMenus}
                onExportLayout={props.onExportLayout}
                onImportLayoutFile={props.onImportLayoutFile}
            />
        </div>
    );
}

type TopBarMenuControls = Omit<ReturnType<typeof useTopBarMenus>, 'topbarRef' | 'fileInputRef'>;

function TopBarLeftGroup(props: {
    topBarProps: TopBarProps;
    menus: TopBarMenuControls;
    pendingByView: Record<string, string[]>;
    activePendingNew: string[];
}): React.ReactElement {
    const { topBarProps, menus, pendingByView, activePendingNew } = props;
    const { diagram, layout, activeViewId, activeView, isDirty } = topBarProps;

    return (
        <div className="dg-topbar-group dg-topbar-left">
            <div className="dg-topbar-brand">
                <span className="dg-topbar-title" title={diagram.title}>
                    {diagram.title}
                </span>
                {isDirty ? (
                    <span
                        className="dg-unsaved-dot"
                        title="Neuložené změny rozložení"
                        aria-label="Neuložené změny rozložení"
                    />
                ) : null}
            </div>
            <span className="dg-topbar-sep" />
            <ViewsMenu
                layout={layout}
                activeViewId={activeViewId}
                activeView={activeView}
                pendingByView={pendingByView}
                activePendingNew={activePendingNew}
                isOpen={menus.openMenu === 'views'}
                newViewLabel={menus.newViewLabel}
                renamingViewId={menus.renamingViewId}
                renameDraft={menus.renameDraft}
                onToggleOpen={() => menus.toggleMenu('views')}
                onClose={menus.closeMenu}
                onSwitchView={topBarProps.onSwitchView}
                onCreateView={topBarProps.onCreateView}
                onDuplicateView={topBarProps.onDuplicateView}
                onRenameView={topBarProps.onRenameView}
                onDeleteView={topBarProps.onDeleteView}
                onRevealNewNodes={topBarProps.onRevealNewNodes}
                onChangeNewViewLabel={menus.setNewViewLabel}
                onStartRename={menus.startRename}
                onChangeRenameDraft={menus.setRenameDraft}
                onCancelRename={menus.cancelRename}
            />
            <VisibilityMenu
                diagram={diagram}
                darkMode={layout.darkMode}
                activeViewId={activeViewId}
                activeView={activeView}
                activePendingNew={activePendingNew}
                isOpen={menus.openMenu === 'visibility'}
                visFilter={menus.visFilter}
                onToggleOpen={() => menus.toggleMenu('visibility')}
                onChangeVisFilter={menus.setVisFilter}
                onRevealNewNodes={topBarProps.onRevealNewNodes}
                onToggleNodeVisibility={topBarProps.onToggleNodeVisibility}
                onSetNodesVisibility={topBarProps.onSetNodesVisibility}
            />
        </div>
    );
}

/** Main application toolbar with view management, visibility, detail controls, and layout export. */
export function TopBar(props: TopBarProps): React.ReactElement {
    const { diagram, layout, activeViewId, activeView, newNodesByView } = props;
    const { topbarRef, fileInputRef, ...menuControls } = useTopBarMenus();
    const pendingByView = useMemo(
        () => computePendingByView(layout.views, newNodesByView),
        [layout.views, newNodesByView],
    );
    const activePendingNew = pendingByView[activeViewId] ?? [];
    const hasLayers = useMemo(() => hasAnyLayerMembers(diagram), [diagram]);

    return (
        <header ref={topbarRef} className="dg-topbar">
            <TopBarLeftGroup
                topBarProps={props}
                menus={menuControls}
                pendingByView={pendingByView}
                activePendingNew={activePendingNew}
            />

            <TopBarCenterControls
                diagramKind={diagram.kind}
                detailLevel={activeView.detailLevel}
                edgeMode={activeView.edgeMode}
                onChangeDetailLevel={props.onChangeDetailLevel}
                onChangeEdgeMode={props.onChangeEdgeMode}
            />

            <TopBarRightActions
                layout={layout}
                hasLayers={hasLayers}
                isDirty={props.isDirty}
                isAutoLayoutRunning={props.isAutoLayoutRunning}
                canUseFsaa={props.canUseFsaa}
                statusMessage={props.statusMessage}
                openExport={menuControls.openMenu === 'export'}
                fileInputRef={fileInputRef}
                onOpenSearch={props.onOpenSearch}
                onToggleLayers={props.onToggleLayers}
                onToggleGrid={props.onToggleGrid}
                onToggleTheme={props.onToggleTheme}
                onRunAutoLayout={props.onRunAutoLayout}
                onToggleExport={() => menuControls.toggleMenu('export')}
                onCloseMenus={menuControls.closeMenu}
                onExportLayout={props.onExportLayout}
                onImportLayoutFile={props.onImportLayoutFile}
            />
        </header>
    );
}
