import { createEmptyView, setSafeProp } from '../../../src/core/layout/schema.js';
import type { LayoutFile, Point, ViewLayout } from '../../../src/core/model/types.js';

const RESERVED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Deep-clone a single ViewLayout with an optional label override. */
export function cloneViewLayout(view: ViewLayout, labelOverride?: string): ViewLayout {
    const nodes: Record<string, Point> = {};
    for (const [nodeId, pt] of Object.entries(view.nodes)) {
        setSafeProp(nodes, nodeId, { x: pt.x, y: pt.y });
    }

    const notes: Record<string, Point & { width?: number }> = {};
    for (const [noteId, notePos] of Object.entries(view.notes)) {
        setSafeProp(
            notes,
            noteId,
            notePos.width !== undefined
                ? { x: notePos.x, y: notePos.y, width: notePos.width }
                : { x: notePos.x, y: notePos.y },
        );
    }

    const groups: Record<string, { collapsed: boolean }> = {};
    for (const [groupId, groupState] of Object.entries(view.groups)) {
        setSafeProp(groups, groupId, { collapsed: groupState.collapsed });
    }

    const edges: Record<string, { bendPoints: Point[] }> = {};
    for (const [edgeKey, edgeState] of Object.entries(view.edges)) {
        setSafeProp(edges, edgeKey, {
            bendPoints: edgeState.bendPoints.map((pt) => ({ x: pt.x, y: pt.y })),
        });
    }

    return {
        label: labelOverride ?? view.label,
        detailLevel: view.detailLevel,
        edgeMode: view.edgeMode,
        viewport: {
            x: view.viewport.x,
            y: view.viewport.y,
            zoom: view.viewport.zoom,
        },
        nodes,
        notes,
        groups,
        edges,
        hiddenNodes: [...view.hiddenNodes],
    };
}

function cloneViewsMap(views: Record<string, ViewLayout>): Record<string, ViewLayout> {
    const cloned: Record<string, ViewLayout> = {};
    for (const [key, view] of Object.entries(views)) {
        setSafeProp(cloned, key, cloneViewLayout(view));
    }
    return cloned;
}

function toViewIdSlug(label: string): string {
    const slug = label
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
    if (!slug || RESERVED_KEYS.has(slug)) {
        return 'view';
    }
    return slug;
}

function createUniqueViewId(layout: LayoutFile, label: string, explicitId?: string): string {
    const rawBase = explicitId?.trim() ? toViewIdSlug(explicitId) : toViewIdSlug(label);
    const base = rawBase === 'default' ? 'view' : rawBase;
    if (!Object.hasOwn(layout.views, base) && !RESERVED_KEYS.has(base)) {
        return base;
    }
    let counter = 2;
    while (
        Object.hasOwn(layout.views, `${base}-${counter}`) ||
        RESERVED_KEYS.has(`${base}-${counter}`)
    ) {
        counter += 1;
    }
    return `${base}-${counter}`;
}

/** Create a new view preserving existing node/note positions from the base view. */
export function createView(
    layout: LayoutFile,
    label: string,
    options?: { id?: string; switchTo?: boolean },
): LayoutFile {
    const trimmed = label.trim();
    if (!trimmed) {
        throw new Error('Název pohledu nesmí být prázdný.');
    }

    const newId = createUniqueViewId(layout, trimmed, options?.id);
    const baseSource = layout.views.default ?? layout.views[layout.currentView];
    const freshView = createEmptyView(trimmed);

    if (baseSource) {
        const cloned = cloneViewLayout(baseSource, trimmed);
        freshView.nodes = cloned.nodes;
        freshView.notes = cloned.notes;
        for (const groupId of Object.keys(cloned.groups)) {
            setSafeProp(freshView.groups, groupId, { collapsed: false });
        }
    }

    const views = cloneViewsMap(layout.views);
    setSafeProp(views, newId, freshView);

    return {
        ...layout,
        currentView: options?.switchTo === false ? layout.currentView : newId,
        views,
    };
}

/** Duplicate an existing view into a new view with a unique ID. */
export function duplicateView(
    layout: LayoutFile,
    sourceViewId: string = layout.currentView,
    newLabel?: string,
    options?: { id?: string; switchTo?: boolean },
): LayoutFile {
    if (!Object.hasOwn(layout.views, sourceViewId)) {
        throw new Error(`Neznámý pohled "${sourceViewId}".`);
    }
    const source = layout.views[sourceViewId];
    const resolvedLabel = newLabel?.trim() || `${source.label} (kopie)`;
    const newId = createUniqueViewId(layout, resolvedLabel, options?.id);

    const views = cloneViewsMap(layout.views);
    setSafeProp(views, newId, cloneViewLayout(source, resolvedLabel));

    return {
        ...layout,
        currentView: options?.switchTo === false ? layout.currentView : newId,
        views,
    };
}

/** Rename a view label without changing its key. */
export function renameView(layout: LayoutFile, viewId: string, newLabel: string): LayoutFile {
    const trimmed = newLabel.trim();
    if (!trimmed) {
        throw new Error('Název pohledu nesmí být prázdný.');
    }
    if (!Object.hasOwn(layout.views, viewId)) {
        throw new Error(`Neznámý pohled "${viewId}".`);
    }

    const views = cloneViewsMap(layout.views);
    views[viewId].label = trimmed;
    return {
        ...layout,
        views,
    };
}

/** Delete a non-default view and switch currentView if needed. */
export function deleteView(layout: LayoutFile, viewId: string): LayoutFile {
    if (viewId === 'default') {
        throw new Error("Výchozí pohled 'default' nelze smazat.");
    }
    if (!Object.hasOwn(layout.views, viewId)) {
        return layout;
    }
    const remainingKeys = Object.keys(layout.views).filter((k) => k !== viewId);
    if (remainingKeys.length === 0) {
        throw new Error('Nelze smazat poslední pohled v layoutu.');
    }

    const views: Record<string, ViewLayout> = {};
    for (const key of remainingKeys) {
        setSafeProp(views, key, cloneViewLayout(layout.views[key]));
    }

    const nextCurrent =
        layout.currentView === viewId
            ? Object.hasOwn(views, 'default')
                ? 'default'
                : remainingKeys[0]
            : layout.currentView;

    return {
        ...layout,
        currentView: nextCurrent,
        views,
    };
}

/** Toggle a single node's hidden state in the target view. */
export function toggleNodeVisibility(
    layout: LayoutFile,
    nodeId: string,
    viewId: string = layout.currentView,
): LayoutFile {
    const targetId = Object.hasOwn(layout.views, viewId) ? viewId : layout.currentView;
    const current = layout.views[targetId];
    if (!current) {
        return layout;
    }

    const views = cloneViewsMap(layout.views);
    const target = views[targetId];
    if (target.hiddenNodes.includes(nodeId)) {
        target.hiddenNodes = target.hiddenNodes.filter((id) => id !== nodeId);
    } else {
        target.hiddenNodes = [...target.hiddenNodes, nodeId];
    }

    return {
        ...layout,
        views,
    };
}

/** Set visibility for a batch of nodes in the target view. */
export function setNodesVisibility(
    layout: LayoutFile,
    nodeIds: readonly string[],
    visible: boolean,
    viewId: string = layout.currentView,
): LayoutFile {
    const targetId = Object.hasOwn(layout.views, viewId) ? viewId : layout.currentView;
    const current = layout.views[targetId];
    if (!current || nodeIds.length === 0) {
        return layout;
    }

    const targetSet = new Set(nodeIds);
    const views = cloneViewsMap(layout.views);
    const target = views[targetId];

    if (visible) {
        target.hiddenNodes = target.hiddenNodes.filter((id) => !targetSet.has(id));
    } else {
        const existing = new Set(target.hiddenNodes);
        const nextHidden = [...target.hiddenNodes];
        for (const id of nodeIds) {
            if (!existing.has(id)) {
                existing.add(id);
                nextHidden.push(id);
            }
        }
        target.hiddenNodes = nextHidden;
    }

    return {
        ...layout,
        views,
    };
}

/** Reveal newly added nodes in a view while keeping manually hidden nodes hidden. */
export function unhideNewNodes(
    layout: LayoutFile,
    newNodeIds: readonly string[],
    viewId: string = layout.currentView,
): LayoutFile {
    if (newNodeIds.length === 0) {
        return layout;
    }
    const targetId = Object.hasOwn(layout.views, viewId) ? viewId : layout.currentView;
    const current = layout.views[targetId];
    if (!current) {
        return layout;
    }

    const toReveal = new Set(newNodeIds);
    const views = cloneViewsMap(layout.views);
    views[targetId].hiddenNodes = views[targetId].hiddenNodes.filter((id) => !toReveal.has(id));

    return {
        ...layout,
        views,
    };
}
