import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyLayout, serializeLayoutJson } from '../../src/core/layout/schema.js';
import type { Diagram, LayoutFile } from '../../src/core/model/types.js';
import {
    advanceDraftSession,
    canUseFileSystemAccess,
    makeDraftStorageKey,
    pruneLayoutForExport,
    safeClearDraft,
    safeReadDraft,
    safeWriteDraft,
    saveLayoutExport,
    shouldPersistDraft,
} from '../../viewer/src/state/persistence.js';

function createMemoryStorage(): Storage {
    const map = new Map<string, string>();
    return {
        get length() {
            return map.size;
        },
        clear() {
            map.clear();
        },
        getItem(key: string) {
            return map.get(key) ?? null;
        },
        key(index: number) {
            return Array.from(map.keys())[index] ?? null;
        },
        removeItem(key: string) {
            map.delete(key);
        },
        setItem(key: string, value: string) {
            map.set(key, value);
        },
    };
}

describe('persistence (file:// safety — Review Focus #3)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('canUseFileSystemAccess always returns false on file:// even when isSecureContext is true', () => {
        const picker = vi.fn();

        expect(
            canUseFileSystemAccess({
                location: { protocol: 'file:' } as Location,
                isSecureContext: false,
                showSaveFilePicker: picker,
            }),
        ).toBe(false);

        expect(
            canUseFileSystemAccess({
                location: { protocol: 'file:' } as Location,
                isSecureContext: true,
                showSaveFilePicker: picker,
            }),
        ).toBe(false);
    });

    it('canUseFileSystemAccess returns true on http:/https: in a secure context with showSaveFilePicker', () => {
        const picker = vi.fn();

        expect(
            canUseFileSystemAccess({
                location: { protocol: 'http:' } as Location,
                isSecureContext: true,
                showSaveFilePicker: picker,
            }),
        ).toBe(true);

        expect(
            canUseFileSystemAccess({
                location: { protocol: 'https:' } as Location,
                isSecureContext: true,
                showSaveFilePicker: picker,
            }),
        ).toBe(true);

        expect(
            canUseFileSystemAccess({
                location: { protocol: 'https:' } as Location,
                isSecureContext: false,
                showSaveFilePicker: picker,
            }),
        ).toBe(false);

        expect(
            canUseFileSystemAccess({
                location: { protocol: 'https:' } as Location,
                isSecureContext: true,
            }),
        ).toBe(false);
    });

    it('safeReadDraft and safeWriteDraft handle SecurityError and null storage without throwing', () => {
        const layout = createEmptyLayout();

        expect(safeReadDraft(null, 'k')).toBeNull();
        expect(safeWriteDraft(null, 'k', layout)).toBe(false);
        expect(safeClearDraft(null, 'k')).toBe(false);

        const throwingStorage: Storage = {
            length: 0,
            clear() {
                throw new DOMException('Blocked', 'SecurityError');
            },
            getItem() {
                throw new DOMException('Blocked', 'SecurityError');
            },
            key() {
                return null;
            },
            removeItem() {
                throw new DOMException('Blocked', 'SecurityError');
            },
            setItem() {
                throw new DOMException('Blocked', 'SecurityError');
            },
        };

        expect(() => safeReadDraft(throwingStorage, 'k')).not.toThrow();
        expect(safeReadDraft(throwingStorage, 'k')).toBeNull();

        expect(() => safeWriteDraft(throwingStorage, 'k', layout)).not.toThrow();
        expect(safeWriteDraft(throwingStorage, 'k', layout)).toBe(false);

        expect(() => safeClearDraft(throwingStorage, 'k')).not.toThrow();
        expect(safeClearDraft(throwingStorage, 'k')).toBe(false);
    });

    it('roundtrips valid layouts and ignores malformed draft JSON', () => {
        const storage = createMemoryStorage();
        const layout = createEmptyLayout();
        layout.darkMode = false;
        layout.views.default.nodes.OrderFacade = { x: 120, y: 240 };

        const key = makeDraftStorageKey('orders.dg.layout.json', 'Orders');
        expect(safeWriteDraft(storage, key, layout)).toBe(true);
        expect(safeReadDraft(storage, key)).toEqual(layout);

        storage.setItem(key, '{not valid json');
        expect(safeReadDraft(storage, key)).toBeNull();

        expect(safeClearDraft(storage, key)).toBe(true);
        expect(storage.getItem(key)).toBeNull();
    });

    it('saveLayoutExport never calls showSaveFilePicker on file:// and falls back to download', async () => {
        const layout = createEmptyLayout();
        const showSaveFilePicker = vi.fn();
        const click = vi.fn();
        const remove = vi.fn();
        const anchor = {
            href: '',
            download: '',
            style: {} as Record<string, string>,
            click,
            remove,
        };

        vi.stubGlobal('window', {
            location: { protocol: 'file:' },
            isSecureContext: true,
            showSaveFilePicker,
        });
        vi.stubGlobal('document', {
            createElement: vi.fn(() => anchor),
            body: { appendChild: vi.fn() },
        });
        vi.stubGlobal('URL', {
            createObjectURL: vi.fn(() => 'blob:mock-url'),
            revokeObjectURL: vi.fn(),
        });

        const result = await saveLayoutExport(layout, 'diagram.dg.layout.json', 'fsaa');

        expect(result).toBe('downloaded');
        expect(showSaveFilePicker).not.toHaveBeenCalled();
        expect(anchor.download).toBe('diagram.dg.layout.json');
        expect(click).toHaveBeenCalledTimes(1);
    });

    it('saveLayoutExport uses showSaveFilePicker on https secure context and supports copy mode', async () => {
        const layout = createEmptyLayout();
        const write = vi.fn();
        const close = vi.fn();
        const showSaveFilePicker = vi.fn(async () => ({
            createWritable: async () => ({ write, close }),
        }));
        const writeText = vi.fn(async () => {});

        vi.stubGlobal('window', {
            location: { protocol: 'https:' },
            isSecureContext: true,
            showSaveFilePicker,
        });
        vi.stubGlobal('navigator', {
            clipboard: { writeText },
        });

        const fsaaResult = await saveLayoutExport(layout, 'diagram.dg.layout.json', 'fsaa');
        expect(fsaaResult).toBe('saved');
        expect(showSaveFilePicker).toHaveBeenCalledTimes(1);
        expect(write).toHaveBeenCalledWith(serializeLayoutJson(layout));
        expect(close).toHaveBeenCalledTimes(1);

        const copyResult = await saveLayoutExport(layout, 'diagram.dg.layout.json', 'copy');
        expect(copyResult).toBe('copied');
        expect(writeText).toHaveBeenCalledWith(serializeLayoutJson(layout));
    });

    it('pruneLayoutForExport removes soft-ignored nodes, edges, notes, and groups missing from diagram', () => {
        const diagram: Diagram = {
            kind: 'classes',
            title: 'Prune Test',
            classes: [
                { id: 'A', title: 'A', status: 'unchanged', props: [], methods: [] },
                { id: 'B', title: 'B', status: 'new', props: [], methods: [] },
            ],
            pages: [],
            edges: [
                {
                    from: { nodeId: 'A' },
                    to: { nodeId: 'B' },
                    style: 'solid',
                    direction: 'forward',
                },
            ],
            groups: [{ id: 'g1', title: 'Core', members: ['A', 'B'] }],
            notes: [{ id: 'n1', content: 'Keep me' }],
        };

        const layout: LayoutFile = {
            version: '1.0',
            darkMode: true,
            showGrid: true,
            currentView: 'default',
            views: {
                default: {
                    label: 'Výchozí',
                    detailLevel: 'all',
                    edgeMode: 'all',
                    viewport: { x: 0, y: 0, zoom: 1 },
                    nodes: {
                        A: { x: 10, y: 20 },
                        B: { x: 30, y: 40 },
                        DeletedNode: { x: 500, y: 600 },
                    },
                    notes: {
                        n1: { x: 100, y: 100, width: 250 },
                        DeletedNote: { x: 800, y: 800, width: 250 },
                    },
                    groups: {
                        g1: { collapsed: false },
                        DeletedGroup: { collapsed: true },
                    },
                    edges: {
                        'A->B': { bendPoints: [{ x: 20, y: 30 }] },
                        'A->DeletedNode': { bendPoints: [{ x: 200, y: 300 }] },
                    },
                    hiddenNodes: ['B', 'DeletedNode'],
                },
            },
        };

        const snapshot = structuredClone(layout);
        const pruned = pruneLayoutForExport(layout, diagram);

        expect(layout).toEqual(snapshot);
        expect(pruned.views.default.nodes).toEqual({
            A: { x: 10, y: 20 },
            B: { x: 30, y: 40 },
        });
        expect(pruned.views.default.notes).toEqual({
            n1: { x: 100, y: 100, width: 250 },
        });
        expect(pruned.views.default.groups).toEqual({
            g1: { collapsed: false },
        });
        expect(pruned.views.default.edges).toEqual({
            'A->B': { bendPoints: [{ x: 20, y: 30 }] },
        });
        expect(pruned.views.default.hiddenNodes).toEqual(['B']);
    });

    it('saveLayoutExport copy mode falls back to document.execCommand when clipboard API rejects on file://', async () => {
        const layout = createEmptyLayout();
        const textarea = {
            value: '',
            style: {} as Record<string, string>,
            setAttribute: vi.fn(),
            select: vi.fn(),
            remove: vi.fn(),
        };
        const execCommand = vi.fn(() => true);

        vi.stubGlobal('navigator', {
            clipboard: {
                writeText: vi.fn(async () => {
                    throw new DOMException('NotAllowedError', 'NotAllowedError');
                }),
            },
        });
        vi.stubGlobal('document', {
            createElement: vi.fn(() => textarea),
            body: { appendChild: vi.fn() },
            execCommand,
        });

        const result = await saveLayoutExport(layout, 'diagram.dg.layout.json', 'copy');

        expect(result).toBe('copied');
        expect(textarea.value).toBe(serializeLayoutJson(layout));
        expect(textarea.select).toHaveBeenCalledTimes(1);
        expect(execCommand).toHaveBeenCalledWith('copy');
    });

    it('pruneLayoutForExport preserves existing pages and parallel edge keys while pruning deleted pages', () => {
        const diagram: Diagram = {
            kind: 'pages',
            title: 'Pages Prune',
            classes: [],
            pages: [
                {
                    id: 'list',
                    title: 'List',
                    status: 'unchanged',
                    viewport: 'desktop',
                    source: { type: 'html', content: '<p>List</p>' },
                },
                {
                    id: 'detail',
                    title: 'Detail',
                    status: 'changed',
                    viewport: 'mobile',
                    source: { type: 'html', content: '<p>Detail</p>' },
                },
            ],
            edges: [
                {
                    id: 'row-click',
                    from: { nodeId: 'list' },
                    to: { nodeId: 'detail' },
                    style: 'solid',
                    direction: 'forward',
                    label: 'row',
                },
                {
                    id: 'edit-click',
                    from: { nodeId: 'list' },
                    to: { nodeId: 'detail' },
                    style: 'dashed',
                    direction: 'forward',
                    label: 'edit',
                },
            ],
            groups: [],
            notes: [],
        };

        const layout: LayoutFile = {
            version: '1.0',
            darkMode: true,
            showGrid: true,
            currentView: 'default',
            views: {
                default: {
                    label: 'Výchozí',
                    detailLevel: 'all',
                    edgeMode: 'all',
                    viewport: { x: 0, y: 0, zoom: 1 },
                    nodes: {
                        list: { x: 20, y: 40 },
                        detail: { x: 380, y: 40 },
                        removed_page: { x: 700, y: 40 },
                    },
                    notes: {},
                    groups: {},
                    edges: {
                        'list->detail#row-click': { bendPoints: [{ x: 310, y: 80 }] },
                        'list->detail#edit-click': { bendPoints: [{ x: 310, y: 120 }] },
                        'list->removed_page': { bendPoints: [{ x: 500, y: 80 }] },
                    },
                    hiddenNodes: ['removed_page', 'detail', 'detail'],
                },
            },
        };

        const pruned = pruneLayoutForExport(layout, diagram);
        expect(Object.keys(pruned.views.default.nodes).sort()).toEqual(['detail', 'list']);
        expect(Object.keys(pruned.views.default.edges).sort()).toEqual([
            'list->detail#edit-click',
            'list->detail#row-click',
        ]);
        expect(pruned.views.default.hiddenNodes).toEqual(['detail']);
    });

    it('draft session preserves pendingDraft on viewport-only navigation until structural edit or resolution', () => {
        const draft = createEmptyLayout();
        draft.views.default.nodes.A = { x: 250, y: 120 };

        const initial = { pendingDraft: draft, hasStructuralEdit: false };
        expect(shouldPersistDraft(initial)).toBe(false);

        // Pan / zoom / Fit while recovery banner is open must preserve pendingDraft and block draft writes
        const afterViewport = advanceDraftSession(initial, 'viewport');
        expect(afterViewport.pendingDraft).toBe(draft);
        expect(afterViewport.hasStructuralEdit).toBe(false);
        expect(shouldPersistDraft(afterViewport)).toBe(false);

        // Structural edit resolves banner and enables draft persistence
        const afterStructural = advanceDraftSession(afterViewport, 'structural');
        expect(afterStructural.pendingDraft).toBeNull();
        expect(afterStructural.hasStructuralEdit).toBe(true);
        expect(shouldPersistDraft(afterStructural)).toBe(true);

        // Discard or explicit save resets persistence flag until next structural edit
        const afterDiscard = advanceDraftSession(initial, 'discard');
        expect(afterDiscard.pendingDraft).toBeNull();
        expect(afterDiscard.hasStructuralEdit).toBe(false);
        expect(shouldPersistDraft(afterDiscard)).toBe(false);

        const afterSaved = advanceDraftSession(afterStructural, 'saved');
        expect(afterSaved.pendingDraft).toBeNull();
        expect(afterSaved.hasStructuralEdit).toBe(false);
        expect(shouldPersistDraft(afterSaved)).toBe(false);
    });
});
