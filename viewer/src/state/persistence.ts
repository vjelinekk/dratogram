import {
    parseLayoutJson,
    serializeLayoutJson,
    setSafeProp,
} from '../../../src/core/layout/schema.js';
import { assignEdgeKeys } from '../../../src/core/model/edgeKey.js';
import type { Diagram, LayoutFile, ViewLayout } from '../../../src/core/model/types.js';

export type WindowForFsaa = Pick<Window, 'location' | 'isSecureContext'> & {
    showSaveFilePicker?: unknown;
};

interface SaveFilePickerWritable {
    write(data: string): Promise<void>;
    close(): Promise<void>;
}

interface SaveFilePickerHandle {
    createWritable(): Promise<SaveFilePickerWritable>;
}

interface WindowWithSavePicker extends WindowForFsaa {
    showSaveFilePicker?: (options?: {
        suggestedName?: string;
        types?: Array<{
            description?: string;
            accept: Record<string, string[]>;
        }>;
    }) => Promise<SaveFilePickerHandle>;
}

/** Return true only on http(s) secure contexts with File System Access API; never on file://. */
export function canUseFileSystemAccess(win: WindowForFsaa): boolean {
    if (!win || !win.location) {
        return false;
    }
    const protocol = (win.location.protocol ?? '').toLowerCase();
    if (protocol === 'file:') {
        return false;
    }
    if (protocol !== 'http:' && protocol !== 'https:') {
        return false;
    }
    return Boolean(win.isSecureContext) && typeof win.showSaveFilePicker === 'function';
}

/** Safely access window.localStorage without throwing on restricted origins. */
export function getSafeStorage(): Storage | null {
    try {
        if (typeof globalThis.window === 'undefined') {
            return null;
        }
        return globalThis.window.localStorage ?? null;
    } catch {
        return null;
    }
}

/** Build a localStorage draft key scoped by filename and diagram title. */
export function makeDraftStorageKey(suggestedFilename: string, diagramTitle: string): string {
    return `dratogram:draft:${suggestedFilename}:${diagramTitle}`;
}

/** Read and validate a persisted layout draft, returning null on errors or missing data. */
export function safeReadDraft(storage: Storage | null, key: string): LayoutFile | null {
    if (!storage) {
        return null;
    }
    try {
        const raw = storage.getItem(key);
        if (!raw) {
            return null;
        }
        return parseLayoutJson(raw);
    } catch {
        return null;
    }
}

/** Write a layout draft to storage best-effort without throwing on quota/security errors. */
export function safeWriteDraft(storage: Storage | null, key: string, layout: LayoutFile): boolean {
    if (!storage) {
        return false;
    }
    try {
        const json = serializeLayoutJson(layout);
        storage.setItem(key, json);
        return true;
    } catch {
        return false;
    }
}

/** Remove a persisted draft from storage best-effort. */
export function safeClearDraft(storage: Storage | null, key: string): boolean {
    if (!storage) {
        return false;
    }
    try {
        storage.removeItem(key);
        return true;
    } catch {
        return false;
    }
}

export interface DraftSessionState {
    pendingDraft: LayoutFile | null;
    hasStructuralEdit: boolean;
}

export type DraftSessionEvent = 'viewport' | 'structural' | 'discard' | 'saved';

/** Advance draft recovery session state while preserving pendingDraft across viewport moves. */
export function advanceDraftSession(
    state: DraftSessionState,
    event: DraftSessionEvent,
): DraftSessionState {
    if (event === 'viewport') {
        return state;
    }
    if (event === 'discard' || event === 'saved') {
        return {
            pendingDraft: null,
            hasStructuralEdit: false,
        };
    }
    return {
        pendingDraft: null,
        hasStructuralEdit: true,
    };
}

/** Return true when structural edits exist and no unresolved recovery banner blocks persistence. */
export function shouldPersistDraft(state: DraftSessionState): boolean {
    return state.hasStructuralEdit && state.pendingDraft === null;
}

interface PruneSets {
    validNodeIds: Set<string>;
    validNoteIds: Set<string>;
    validGroupIds: Set<string>;
    validEdgeKeys: Set<string>;
}

function pruneViewForExport(view: ViewLayout, sets: PruneSets): ViewLayout {
    const nodes: ViewLayout['nodes'] = {};
    for (const [nodeId, pos] of Object.entries(view.nodes)) {
        if (sets.validNodeIds.has(nodeId)) {
            setSafeProp(nodes, nodeId, { x: pos.x, y: pos.y });
        }
    }

    const notes: ViewLayout['notes'] = {};
    for (const [noteId, notePos] of Object.entries(view.notes)) {
        if (sets.validNoteIds.has(noteId)) {
            setSafeProp(
                notes,
                noteId,
                notePos.width !== undefined
                    ? { x: notePos.x, y: notePos.y, width: notePos.width }
                    : { x: notePos.x, y: notePos.y },
            );
        }
    }

    const groups: ViewLayout['groups'] = {};
    for (const [groupId, groupState] of Object.entries(view.groups)) {
        if (sets.validGroupIds.has(groupId)) {
            setSafeProp(groups, groupId, { collapsed: groupState.collapsed });
        }
    }

    const edges: ViewLayout['edges'] = {};
    for (const [edgeKey, edgeState] of Object.entries(view.edges)) {
        if (sets.validEdgeKeys.has(edgeKey)) {
            setSafeProp(edges, edgeKey, {
                bendPoints: edgeState.bendPoints.map((pt) => ({ x: pt.x, y: pt.y })),
            });
        }
    }

    const seenHidden = new Set<string>();
    const hiddenNodes: string[] = [];
    for (const nodeId of view.hiddenNodes) {
        if (sets.validNodeIds.has(nodeId) && !seenHidden.has(nodeId)) {
            seenHidden.add(nodeId);
            hiddenNodes.push(nodeId);
        }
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
        hiddenNodes,
    };
}

/** Prune layout entries for nodes, notes, groups, and edges no longer present in diagram. */
export function pruneLayoutForExport(layout: LayoutFile, diagram: Diagram): LayoutFile {
    const sets: PruneSets = {
        validNodeIds: new Set<string>([
            ...diagram.classes.map((cls) => cls.id),
            ...diagram.pages.map((page) => page.id),
        ]),
        validNoteIds: new Set<string>(diagram.notes.map((note) => note.id)),
        validGroupIds: new Set<string>(diagram.groups.map((group) => group.id)),
        validEdgeKeys: new Set<string>(assignEdgeKeys(diagram.edges).values()),
    };

    const prunedViews: Record<string, ViewLayout> = {};
    for (const [viewId, view] of Object.entries(layout.views)) {
        setSafeProp(prunedViews, viewId, pruneViewForExport(view, sets));
    }

    return {
        version: layout.version,
        darkMode: layout.darkMode,
        showGrid: layout.showGrid,
        currentView: layout.currentView,
        views: prunedViews,
    };
}

function triggerJsonDownload(json: string, filename: string): void {
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => {
        try {
            URL.revokeObjectURL(url);
        } catch {
            // Ignore cleanup errors
        }
    }, 1000);
}

async function copyTextToClipboard(text: string): Promise<void> {
    if (
        typeof globalThis.navigator !== 'undefined' &&
        globalThis.navigator.clipboard &&
        typeof globalThis.navigator.clipboard.writeText === 'function'
    ) {
        try {
            await globalThis.navigator.clipboard.writeText(text);
            return;
        } catch {
            // Fall through to execCommand fallback on file:// or restricted origins
        }
    }

    if (typeof globalThis.document !== 'undefined') {
        const textarea = globalThis.document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.top = '-9999px';
        textarea.style.left = '-9999px';
        globalThis.document.body.appendChild(textarea);
        textarea.select();
        const ok =
            typeof globalThis.document.execCommand === 'function'
                ? globalThis.document.execCommand('copy')
                : false;
        textarea.remove();
        if (ok) {
            return;
        }
    }

    throw new Error('Kopírování do schránky není v tomto prohlížeči podporováno.');
}

/** Export layout JSON via Blob download, clipboard copy, or FSAA (falling back cleanly on file://). */
export async function saveLayoutExport(
    layout: LayoutFile,
    filename: string,
    mode: 'download' | 'copy' | 'fsaa',
): Promise<'saved' | 'downloaded' | 'copied'> {
    const json = serializeLayoutJson(layout);

    if (mode === 'copy') {
        await copyTextToClipboard(json);
        return 'copied';
    }

    if (mode === 'fsaa') {
        const win =
            typeof globalThis.window !== 'undefined'
                ? (globalThis.window as unknown as WindowWithSavePicker)
                : undefined;
        if (win && canUseFileSystemAccess(win) && typeof win.showSaveFilePicker === 'function') {
            const handle = await win.showSaveFilePicker({
                suggestedName: filename,
                types: [
                    {
                        description: 'Dratogram Layout JSON',
                        accept: { 'application/json': ['.json'] },
                    },
                ],
            });
            const writable = await handle.createWritable();
            await writable.write(json);
            await writable.close();
            return 'saved';
        }
        triggerJsonDownload(json, filename);
        return 'downloaded';
    }

    triggerJsonDownload(json, filename);
    return 'downloaded';
}
