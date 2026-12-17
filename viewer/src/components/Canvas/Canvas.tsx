import React, { forwardRef, useCallback, useImperativeHandle, useRef } from 'react';
import type {
    BundledPageAsset,
    DetailLevel,
    Diagram,
    PageNode,
    Point,
    ViewLayout,
} from '@core/model/index.js';
import { NOTE_DEFAULT_WIDTH } from '../../geometry/bounds.js';
import { ClassCard } from '../ClassCard/ClassCard.js';
import { EdgeLayer } from '../EdgeLayer/EdgeLayer.js';
import { GroupBox } from '../GroupBox.js';
import { LayerBands } from '../LayerBands.js';
import { NoteCard } from '../NoteCard.js';
import { PageCard } from '../PageCard/PageCard.js';
import { MethodSignaturePopover } from './MethodSignaturePopover.js';
import { useCanvasDrag } from './hooks/useCanvasDrag.js';
import { useCanvasMeasurements } from './hooks/useCanvasMeasurements.js';
import { useCanvasSelection } from './hooks/useCanvasSelection.js';
import { useCanvasViewport } from './hooks/useCanvasViewport.js';
import { useMethodSignaturePopover } from './hooks/useMethodSignaturePopover.js';

export interface PageNodeRenderProps {
    page: PageNode;
    asset?: BundledPageAsset;
    position: Point;
    darkMode: boolean;
    detailLevel: DetailLevel;
    selected: boolean;
    highlighted: boolean;
    dimmed: boolean;
    onPointerDown: (e: React.PointerEvent) => void;
    copiedKey?: string | null;
    onCopyText?: (key: string, text: string) => void;
    onHideNode?: (nodeId: string) => void;
    onOpenLightbox?: (pageId: string) => void;
    registerElement: (el: HTMLDivElement | null) => void;
}

export interface CanvasHandle {
    fitToScreen: () => void;
    zoomIn: () => void;
    zoomOut: () => void;
    focusNode: (nodeId: string) => void;
    getMeasuredSizes: () => Record<string, { width: number; height: number }>;
}

export interface CanvasProps {
    diagram: Diagram;
    view: ViewLayout;
    darkMode: boolean;
    showGrid: boolean;
    showLayers?: boolean;
    assets?: Record<string, BundledPageAsset>;
    selectedNodeId: string | null;
    onSelectNode: (nodeId: string | null) => void;
    focusNodeId?: string | null;
    focusNonce?: number;
    fitNonce?: number;
    onMoveNode: (nodeId: string, pos: Point) => void;
    onMoveNodesBatch: (updates: Record<string, Point>) => void;
    onMoveNote: (noteId: string, pos: Point) => void;
    onResizeNote: (noteId: string, width: number) => void;
    onToggleGroupCollapse: (groupId: string) => void;
    onUpdateEdgeBendPoints: (edgeKey: string, bendPoints: Point[]) => void;
    onChangeViewport: (viewport: ViewLayout['viewport']) => void;
    copiedKey?: string | null;
    onCopyText?: (key: string, text: string) => void;
    onHideNode?: (nodeId: string) => void;
    onOpenPageLightbox?: (pageId: string) => void;
    renderPageNode?: (props: PageNodeRenderProps) => React.ReactNode;
    topOffsetPx?: number;
}

function CanvasHud(props: {
    zoom: number;
    onZoomOut: () => void;
    onZoomIn: () => void;
    onFit: () => void;
}): React.ReactElement {
    return (
        <div className="dg-canvas-hud" onPointerDown={(e) => e.stopPropagation()}>
            <button
                type="button"
                className="dg-hud-btn"
                title="Oddálit"
                aria-label="Oddálit"
                onClick={props.onZoomOut}
            >
                −
            </button>
            <span className="dg-hud-zoom">{Math.round(props.zoom * 100)}%</span>
            <button
                type="button"
                className="dg-hud-btn"
                title="Přiblížit"
                aria-label="Přiblížit"
                onClick={props.onZoomIn}
            >
                +
            </button>
            <span className="dg-hud-sep" />
            <button
                type="button"
                className="dg-hud-btn"
                title="Přizpůsobit obrazovce"
                onClick={props.onFit}
            >
                Fit
            </button>
        </div>
    );
}

function CanvasCardNodes(props: {
    diagram: Diagram;
    view: ViewLayout;
    darkMode: boolean;
    assets?: Record<string, BundledPageAsset>;
    selectedNodeId: string | null;
    meas: ReturnType<typeof useCanvasMeasurements>;
    sel: ReturnType<typeof useCanvasSelection>;
    drag: ReturnType<typeof useCanvasDrag>;
    copiedKey?: string | null;
    onCopyText?: (key: string, text: string) => void;
    onHideNode?: (nodeId: string) => void;
    onOpenPageLightbox?: (pageId: string) => void;
    renderPageNode?: (props: PageNodeRenderProps) => React.ReactNode;
}): React.ReactElement {
    const { diagram, view, darkMode, assets, selectedNodeId, meas, sel, drag } = props;
    return (
        <>
            {diagram.classes.map((cls) => {
                if (meas.hiddenSet.has(cls.id) || meas.collapsedGroupByNode.has(cls.id))
                    return null;
                const isHighlighted = sel.highlightedNodeIds.has(cls.id);
                return (
                    <ClassCard
                        key={cls.id}
                        node={cls}
                        position={meas.nodePositions[cls.id] ?? { x: 0, y: 0 }}
                        darkMode={darkMode}
                        detailLevel={view.detailLevel}
                        selected={selectedNodeId === cls.id}
                        highlighted={isHighlighted}
                        dimmed={sel.hasAnyHighlight && !isHighlighted}
                        hoveredMemberId={
                            sel.hoveredNode?.nodeId === cls.id ? sel.hoveredNode.memberId : null
                        }
                        selectedMemberId={
                            sel.selectedMember?.nodeId === cls.id
                                ? sel.selectedMember.memberId
                                : null
                        }
                        copiedKey={props.copiedKey}
                        onCopyText={props.onCopyText}
                        onPointerDown={drag.handleNodePointerDown}
                        onHideNode={props.onHideNode}
                        onMeasure={meas.handleMeasureClass}
                    />
                );
            })}

            {diagram.pages.map((page) => {
                if (meas.hiddenSet.has(page.id) || meas.collapsedGroupByNode.has(page.id))
                    return null;
                const isHighlighted = sel.highlightedNodeIds.has(page.id);
                const pageProps: PageNodeRenderProps = {
                    page,
                    asset: assets?.[page.id],
                    position: meas.nodePositions[page.id] ?? { x: 0, y: 0 },
                    darkMode,
                    detailLevel: view.detailLevel,
                    selected: selectedNodeId === page.id,
                    highlighted: isHighlighted,
                    dimmed: sel.hasAnyHighlight && !isHighlighted,
                    onPointerDown: (e) => drag.handleNodePointerDown(e, page.id),
                    copiedKey: props.copiedKey,
                    onCopyText: props.onCopyText,
                    onHideNode: props.onHideNode,
                    onOpenLightbox: props.onOpenPageLightbox,
                    registerElement: meas.getPageRefCallback(page.id),
                };
                return props.renderPageNode ? (
                    <React.Fragment key={page.id}>{props.renderPageNode(pageProps)}</React.Fragment>
                ) : (
                    <PageCard key={page.id} {...pageProps} />
                );
            })}
        </>
    );
}

function buildViewportGridStyle(
    showGrid: boolean,
    viewport: ViewLayout['viewport'],
): React.CSSProperties {
    if (!showGrid) return {};
    const gridStep = 24 * viewport.zoom;
    return {
        backgroundImage: 'radial-gradient(circle, var(--dg-grid-dot) 1px, transparent 1px)',
        backgroundSize: `${gridStep}px ${gridStep}px`,
        backgroundPosition: `${viewport.x}px ${viewport.y}px`,
    };
}

function CanvasNoteCards(props: {
    diagram: Diagram;
    darkMode: boolean;
    meas: ReturnType<typeof useCanvasMeasurements>;
    drag: ReturnType<typeof useCanvasDrag>;
}): React.ReactElement {
    return (
        <>
            {props.diagram.notes.map((note) => {
                const np = props.meas.notePositions[note.id] ?? {
                    x: 80,
                    y: 80,
                    width: NOTE_DEFAULT_WIDTH,
                };
                return (
                    <NoteCard
                        key={note.id}
                        note={note}
                        position={{ x: np.x, y: np.y }}
                        width={np.width}
                        darkMode={props.darkMode}
                        onDragStart={props.drag.handleNotePointerDown}
                        onResizeStart={props.drag.handleNoteResizePointerDown}
                        onMeasure={props.meas.handleMeasureNote}
                    />
                );
            })}
        </>
    );
}

function CanvasWorld(props: {
    diagram: Diagram;
    view: ViewLayout;
    darkMode: boolean;
    showLayers: boolean;
    assets?: Record<string, BundledPageAsset>;
    selectedNodeId: string | null;
    meas: ReturnType<typeof useCanvasMeasurements>;
    sel: ReturnType<typeof useCanvasSelection>;
    vp: ReturnType<typeof useCanvasViewport>;
    drag: ReturnType<typeof useCanvasDrag>;
    onToggleGroupCollapse: (groupId: string) => void;
    onUpdateEdgeBendPoints: (edgeKey: string, bendPoints: Point[]) => void;
    copiedKey?: string | null;
    onCopyText?: (key: string, text: string) => void;
    onHideNode?: (nodeId: string) => void;
    onOpenPageLightbox?: (pageId: string) => void;
    renderPageNode?: (props: PageNodeRenderProps) => React.ReactNode;
}): React.ReactElement {
    const { diagram, view, darkMode, showLayers, meas, sel, vp, drag } = props;
    return (
        <div
            className="dg-canvas-world"
            style={{
                transform: `translate(${view.viewport.x}px, ${view.viewport.y}px) scale(${view.viewport.zoom})`,
            }}
        >
            {showLayers ? (
                <LayerBands
                    diagram={diagram}
                    nodeRects={meas.nodeRects}
                    hiddenNodes={meas.hiddenSet}
                />
            ) : null}

            {meas.renderedGroups.map(({ group, bounds, collapsed, visibleMembers }) => {
                const isHighlighted =
                    sel.highlightedGroupIds.has(group.id) ||
                    (!collapsed && visibleMembers.some((id) => sel.highlightedNodeIds.has(id)));
                return (
                    <GroupBox
                        key={group.id}
                        group={group}
                        bounds={bounds}
                        memberCount={visibleMembers.length}
                        collapsed={collapsed}
                        selected={sel.selectedGroupId === group.id}
                        highlighted={isHighlighted}
                        dimmed={sel.hasAnyHighlight && !isHighlighted}
                        onToggleCollapse={props.onToggleGroupCollapse}
                        onPointerDown={drag.handleGroupPointerDown}
                        onMeasureCollapsed={meas.handleMeasureCollapsedGroup}
                    />
                );
            })}

            <EdgeLayer
                edges={diagram.edges}
                edgeMode={view.edgeMode}
                detailLevel={view.detailLevel}
                darkMode={darkMode}
                nodeRects={meas.nodeRects}
                methodOffsets={meas.methodOffsets}
                collapsedGroupByNode={meas.collapsedGroupByNode}
                groupRects={meas.groupRects}
                groupMembersById={meas.groupMembersById}
                hiddenNodes={meas.hiddenSet}
                edgeBendPoints={view.edges}
                activeTarget={sel.activeTarget}
                selectedEdgeKey={sel.selectedEdgeKey}
                hoveredEdgeKey={sel.hoveredEdgeKey}
                clientToWorld={vp.clientToWorld}
                onSelectEdge={sel.handleSelectEdge}
                onUpdateBendPoints={props.onUpdateEdgeBendPoints}
                onStartDragBendPoint={drag.handleStartDragBendPoint}
            />

            <CanvasCardNodes
                diagram={diagram}
                view={view}
                darkMode={darkMode}
                assets={props.assets}
                selectedNodeId={props.selectedNodeId}
                meas={meas}
                sel={sel}
                drag={drag}
                copiedKey={props.copiedKey}
                onCopyText={props.onCopyText}
                onHideNode={props.onHideNode}
                onOpenPageLightbox={props.onOpenPageLightbox}
                renderPageNode={props.renderPageNode}
            />

            <CanvasNoteCards diagram={diagram} darkMode={darkMode} meas={meas} drag={drag} />
        </div>
    );
}

function useCanvasControllers(
    props: CanvasProps,
    viewportRef: React.RefObject<HTMLDivElement | null>,
) {
    const {
        diagram,
        view,
        showLayers = true,
        selectedNodeId,
        topOffsetPx = 0,
        onToggleGroupCollapse,
        onHideNode,
    } = props;
    const meas = useCanvasMeasurements({ diagram, view, showLayers });
    const sel = useCanvasSelection({
        edges: diagram.edges,
        hiddenSet: meas.hiddenSet,
        collapsedGroupByNode: meas.collapsedGroupByNode,
        groupMembersById: meas.groupMembersById,
        selectedNodeId,
        onSelectNode: props.onSelectNode,
    });
    const sigPopover = useMethodSignaturePopover({
        viewportRef,
        classes: diagram.classes,
        detailLevel: view.detailLevel,
        hoveredTarget: sel.hoveredTarget,
    });
    const { clearHover } = sel;
    const { closePopover } = sigPopover;
    const clearHoverAndPopover = useCallback(() => {
        clearHover();
        closePopover();
    }, [clearHover, closePopover]);
    const handleToggleGroupCollapse = useCallback(
        (groupId: string) => {
            clearHoverAndPopover();
            onToggleGroupCollapse(groupId);
        },
        [clearHoverAndPopover, onToggleGroupCollapse],
    );
    const handleHideNode = useCallback(
        (nodeId: string) => {
            clearHoverAndPopover();
            onHideNode?.(nodeId);
        },
        [clearHoverAndPopover, onHideNode],
    );
    const vp = useCanvasViewport({
        viewportRef,
        diagram,
        viewViewport: view.viewport,
        showLayers,
        ...meas,
        focusNodeId: props.focusNodeId,
        focusNonce: props.focusNonce,
        fitNonce: props.fitNonce,
        topOffsetPx,
        onChangeViewport: props.onChangeViewport,
        onFocusSelection: sel.applyFocusSelection,
        onViewportTransform: clearHoverAndPopover,
    });
    const drag = useCanvasDrag({
        groups: diagram.groups,
        viewEdges: view.edges,
        ...meas,
        ...vp,
        ...sel,
        selectEdge: sel.handleSelectEdge,
        clearHover: clearHoverAndPopover,
        onChangeViewport: props.onChangeViewport,
        onMoveNode: props.onMoveNode,
        onMoveNodesBatch: props.onMoveNodesBatch,
        onMoveNote: props.onMoveNote,
        onResizeNote: props.onResizeNote,
        onUpdateEdgeBendPoints: props.onUpdateEdgeBendPoints,
    });

    return {
        meas,
        sel,
        sigPopover,
        vp,
        drag,
        clearHoverAndPopover,
        handleToggleGroupCollapse,
        handleHideNode: onHideNode ? handleHideNode : undefined,
    };
}

/** Interactive pan/zoom canvas rendering layers, groups, orthogonal edges, cards, and notes. */
export const Canvas = forwardRef<CanvasHandle, CanvasProps>(function Canvas(props, ref) {
    const { diagram, view, darkMode, showGrid, showLayers = true, selectedNodeId } = props;
    const viewportRef = useRef<HTMLDivElement | null>(null);
    const {
        meas,
        sel,
        sigPopover,
        vp,
        drag,
        clearHoverAndPopover,
        handleToggleGroupCollapse,
        handleHideNode,
    } = useCanvasControllers(props, viewportRef);

    const { fitToScreen, zoomBy, focusNode } = vp;
    const { getMeasuredSizes } = meas;

    useImperativeHandle(
        ref,
        () => ({
            fitToScreen,
            zoomIn: () => zoomBy(1.2),
            zoomOut: () => zoomBy(1 / 1.2),
            focusNode,
            getMeasuredSizes,
        }),
        [fitToScreen, zoomBy, focusNode, getMeasuredSizes],
    );

    const viewportClasses = [
        'dg-canvas-viewport',
        drag.isPanning ? 'is-panning' : '',
        vp.spacePressed ? 'is-space-pan' : '',
    ]
        .filter(Boolean)
        .join(' ');

    return (
        <div
            ref={viewportRef}
            className={viewportClasses}
            style={buildViewportGridStyle(showGrid, view.viewport)}
            onPointerDown={drag.handleViewportPointerDown}
            onMouseOver={sel.handleViewportMouseOver}
            onMouseLeave={clearHoverAndPopover}
        >
            <CanvasWorld
                diagram={diagram}
                view={view}
                darkMode={darkMode}
                showLayers={showLayers}
                assets={props.assets}
                selectedNodeId={selectedNodeId}
                meas={meas}
                sel={sel}
                vp={vp}
                drag={drag}
                onToggleGroupCollapse={handleToggleGroupCollapse}
                onUpdateEdgeBendPoints={props.onUpdateEdgeBendPoints}
                copiedKey={props.copiedKey}
                onCopyText={props.onCopyText}
                onHideNode={handleHideNode}
                onOpenPageLightbox={props.onOpenPageLightbox}
                renderPageNode={props.renderPageNode}
            />
            {sigPopover.popover ? (
                <MethodSignaturePopover
                    key={`${sigPopover.popover.nodeId}:${sigPopover.popover.method.id}`}
                    popover={sigPopover.popover}
                    copiedKey={props.copiedKey}
                    onCopyText={props.onCopyText}
                    onMouseEnter={sigPopover.handlePopoverMouseEnter}
                    onMouseLeave={sigPopover.handlePopoverMouseLeave}
                />
            ) : null}
            <CanvasHud
                zoom={view.viewport.zoom}
                onZoomOut={() => vp.zoomBy(1 / 1.2)}
                onZoomIn={() => vp.zoomBy(1.2)}
                onFit={vp.fitToScreen}
            />
        </div>
    );
});
