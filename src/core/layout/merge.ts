import type { Diagram, LayoutFile, Note, Point, ViewLayout } from '../model/types.js';
import { computeInitialLayout, placeNewNodes } from './autoLayout.js';
import { createEmptyLayout, setSafeProp } from './schema.js';
import { NOTE_DEFAULT_WIDTH, estimateNodeSize, estimateNoteSize } from './sizing.js';

export interface MergeResult {
    layout: LayoutFile;
    newNodesByView: Record<string, string[]>;
}

function cloneView(view: ViewLayout): ViewLayout {
    const nodes: Record<string, Point> = {};
    for (const [id, pt] of Object.entries(view.nodes)) {
        setSafeProp(nodes, id, { x: pt.x, y: pt.y });
    }

    const notes: Record<string, Point & { width?: number }> = {};
    for (const [id, notePos] of Object.entries(view.notes)) {
        setSafeProp(
            notes,
            id,
            notePos.width !== undefined
                ? { x: notePos.x, y: notePos.y, width: notePos.width }
                : { x: notePos.x, y: notePos.y },
        );
    }

    const groups: Record<string, { collapsed: boolean }> = {};
    for (const [id, groupState] of Object.entries(view.groups)) {
        setSafeProp(groups, id, { collapsed: groupState.collapsed });
    }

    const edges: Record<string, { bendPoints: Point[] }> = {};
    for (const [key, edgeState] of Object.entries(view.edges)) {
        setSafeProp(edges, key, {
            bendPoints: edgeState.bendPoints.map((pt) => ({ x: pt.x, y: pt.y })),
        });
    }

    return {
        label: view.label,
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

function placeMissingNotes(diagram: Diagram, view: ViewLayout, missingNotes: Note[]): void {
    if (missingNotes.length === 0) return;

    const nodeMap = new Map<
        string,
        (typeof diagram.classes)[number] | (typeof diagram.pages)[number]
    >();
    for (const cls of diagram.classes) nodeMap.set(cls.id, cls);
    for (const page of diagram.pages) nodeMap.set(page.id, page);

    const noteMap = new Map<string, Note>();
    for (const note of diagram.notes) noteMap.set(note.id, note);

    let maxRight = -Infinity;
    let minTop = Infinity;

    for (const [id, pt] of Object.entries(view.nodes)) {
        const node = nodeMap.get(id);
        const width = node ? estimateNodeSize(node, view.detailLevel).width : 320;
        maxRight = Math.max(maxRight, pt.x + width);
        minTop = Math.min(minTop, pt.y);
    }

    for (const [id, notePos] of Object.entries(view.notes)) {
        const note = noteMap.get(id);
        const width =
            notePos.width ??
            (note ? estimateNoteSize(note, NOTE_DEFAULT_WIDTH).width : NOTE_DEFAULT_WIDTH);
        maxRight = Math.max(maxRight, notePos.x + width);
        minTop = Math.min(minTop, notePos.y);
    }

    const noteX = Number.isFinite(maxRight) ? Math.ceil(maxRight + 80) : 80;
    let cursorY = Number.isFinite(minTop) ? Math.round(minTop) : 80;

    for (const note of missingNotes) {
        setSafeProp(view.notes, note.id, {
            x: noteX,
            y: cursorY,
            width: NOTE_DEFAULT_WIDTH,
        });
        cursorY += estimateNoteSize(note, NOTE_DEFAULT_WIDTH).height + 24;
    }
}

async function mergeSingleView(
    diagram: Diagram,
    viewId: string,
    existingView: ViewLayout,
    diagramNodeIds: string[],
): Promise<{ view: ViewLayout; addedHidden?: string[] }> {
    const view = cloneView(existingView);

    const missingNodeIds = diagramNodeIds.filter((id) => !Object.hasOwn(view.nodes, id));
    let addedHidden: string[] | undefined;

    if (missingNodeIds.length > 0) {
        const occupied: Record<string, Point> = {};
        for (const [noteId, notePos] of Object.entries(view.notes)) {
            setSafeProp(occupied, noteId, notePos);
        }
        for (const [nodeId, nodePos] of Object.entries(view.nodes)) {
            setSafeProp(occupied, nodeId, nodePos);
        }

        const placed = await placeNewNodes(diagram, occupied, missingNodeIds, view.detailLevel);
        for (const id of missingNodeIds) {
            if (Object.hasOwn(placed, id)) {
                setSafeProp(view.nodes, id, placed[id]);
            }
        }

        if (viewId !== 'default') {
            addedHidden = [];
            for (const id of missingNodeIds) {
                if (!view.hiddenNodes.includes(id)) {
                    view.hiddenNodes.push(id);
                }
                addedHidden.push(id);
            }
        }
    }

    const missingNotes = diagram.notes.filter((note) => !Object.hasOwn(view.notes, note.id));
    placeMissingNotes(diagram, view, missingNotes);

    for (const group of diagram.groups) {
        if (!Object.hasOwn(view.groups, group.id)) {
            setSafeProp(view.groups, group.id, { collapsed: false });
        }
    }

    return { view, addedHidden };
}

/** Merge a regenerated `Diagram` into an existing `LayoutFile` without mutating it. */
export async function mergeLayout(
    diagram: Diagram,
    existing: LayoutFile | null,
): Promise<MergeResult> {
    if (existing === null) {
        const layout = createEmptyLayout();
        const initial = await computeInitialLayout(diagram, layout.views.default.detailLevel);
        layout.views.default.nodes = initial.nodes;
        layout.views.default.notes = initial.notes;
        for (const group of diagram.groups) {
            setSafeProp(layout.views.default.groups, group.id, { collapsed: false });
        }
        return {
            layout,
            newNodesByView: {},
        };
    }

    const diagramNodeIds = [
        ...diagram.classes.map((cls) => cls.id),
        ...diagram.pages.map((page) => page.id),
    ];

    const views: Record<string, ViewLayout> = {};
    const newNodesByView: Record<string, string[]> = {};

    for (const [viewId, existingView] of Object.entries(existing.views)) {
        const { view, addedHidden } = await mergeSingleView(
            diagram,
            viewId,
            existingView,
            diagramNodeIds,
        );
        if (addedHidden && addedHidden.length > 0) {
            setSafeProp(newNodesByView, viewId, addedHidden);
        }
        setSafeProp(views, viewId, view);
    }

    return {
        layout: {
            version: '1.0',
            darkMode: existing.darkMode,
            showGrid: existing.showGrid,
            currentView: existing.currentView,
            views,
        },
        newNodesByView,
    };
}
