import type { DetailLevel, EdgeMode, LayoutFile, Point, ViewLayout } from '../model/types.js';

const DETAIL_LEVELS = new Set<DetailLevel>(['all', 'methods', 'classes']);
const EDGE_MODES = new Set<EdgeMode>(['all', 'focus', 'none']);

export function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function setSafeProp<T>(target: Record<string, T>, key: string, value: T): void {
    Object.defineProperty(target, key, {
        value,
        enumerable: true,
        writable: true,
        configurable: true,
    });
}

export function createEmptyView(label = 'Výchozí'): ViewLayout {
    return {
        label,
        detailLevel: 'all',
        edgeMode: 'all',
        viewport: { x: 0, y: 0, zoom: 1 },
        nodes: {},
        notes: {},
        groups: {},
        edges: {},
        hiddenNodes: [],
    };
}

export function createEmptyLayout(): LayoutFile {
    return {
        version: '1.0',
        darkMode: true,
        showGrid: true,
        currentView: 'default',
        views: {
            default: createEmptyView('Výchozí'),
        },
    };
}

function parseFiniteNumber(value: unknown, context: string): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error(`Invalid layout field ${context}: expected finite number.`);
    }
    return value;
}

function parsePoint(value: unknown, context: string): Point {
    if (!isPlainObject(value)) {
        throw new Error(`Invalid layout field ${context}: expected { x, y } object.`);
    }
    return {
        x: parseFiniteNumber(value.x, `${context}.x`),
        y: parseFiniteNumber(value.y, `${context}.y`),
    };
}

function parseNotePos(value: unknown, context: string): Point & { width?: number } {
    const pt = parsePoint(value, context);
    const obj = value as Record<string, unknown>;
    if (obj.width === undefined) {
        return pt;
    }
    const width = parseFiniteNumber(obj.width, `${context}.width`);
    if (width <= 0) {
        throw new Error(`Invalid layout field ${context}.width: expected positive number.`);
    }
    return { ...pt, width };
}

function parseDetailLevel(value: unknown, context: string): DetailLevel {
    if (value === undefined) return 'all';
    if (typeof value !== 'string' || !DETAIL_LEVELS.has(value as DetailLevel)) {
        throw new Error(`Invalid layout field ${context}: expected 'all' | 'methods' | 'classes'.`);
    }
    return value as DetailLevel;
}

function parseEdgeMode(value: unknown, context: string): EdgeMode {
    if (value === undefined) return 'all';
    if (typeof value !== 'string' || !EDGE_MODES.has(value as EdgeMode)) {
        throw new Error(`Invalid layout field ${context}: expected 'all' | 'focus' | 'none'.`);
    }
    return value as EdgeMode;
}

function parseViewport(value: unknown, context: string): ViewLayout['viewport'] {
    if (value === undefined) {
        return { x: 0, y: 0, zoom: 1 };
    }
    if (!isPlainObject(value)) {
        throw new Error(`Invalid layout field ${context}: expected viewport object.`);
    }
    const x = parseFiniteNumber(value.x, `${context}.x`);
    const y = parseFiniteNumber(value.y, `${context}.y`);
    const zoom = parseFiniteNumber(value.zoom, `${context}.zoom`);
    if (zoom <= 0) {
        throw new Error(`Invalid layout field ${context}.zoom: expected positive number.`);
    }
    return { x, y, zoom };
}

function parseRecord<T>(
    raw: unknown,
    context: string,
    parseEntry: (entry: unknown, entryContext: string) => T,
): Record<string, T> {
    const out: Record<string, T> = {};
    if (raw === undefined) return out;
    if (!isPlainObject(raw)) {
        throw new Error(`Invalid layout field ${context}: expected object.`);
    }
    for (const [key, val] of Object.entries(raw)) {
        setSafeProp(out, key, parseEntry(val, `${context}.${key}`));
    }
    return out;
}

function parseView(raw: unknown, viewId: string): ViewLayout {
    const context = `views.${viewId}`;
    if (!isPlainObject(raw)) {
        throw new Error(`Invalid layout field ${context}: expected view object.`);
    }

    let label = viewId;
    if (raw.label !== undefined) {
        if (typeof raw.label !== 'string') {
            throw new Error(`Invalid layout field ${context}.label: expected string.`);
        }
        label = raw.label;
    }

    const nodes = parseRecord(raw.nodes, `${context}.nodes`, parsePoint);
    const notes = parseRecord(raw.notes, `${context}.notes`, parseNotePos);
    const groups = parseRecord(raw.groups, `${context}.groups`, (entry, entryCtx) => {
        if (!isPlainObject(entry) || typeof entry.collapsed !== 'boolean') {
            throw new Error(`Invalid layout field ${entryCtx}: expected { collapsed: boolean }.`);
        }
        return { collapsed: entry.collapsed };
    });
    const edges = parseRecord(raw.edges, `${context}.edges`, (entry, entryCtx) => {
        if (!isPlainObject(entry)) {
            throw new Error(`Invalid layout field ${entryCtx}: expected { bendPoints: Point[] }.`);
        }
        if (entry.bendPoints === undefined) {
            return { bendPoints: [] };
        }
        if (!Array.isArray(entry.bendPoints)) {
            throw new Error(`Invalid layout field ${entryCtx}.bendPoints: expected array.`);
        }
        return {
            bendPoints: entry.bendPoints.map((pt, idx) =>
                parsePoint(pt, `${entryCtx}.bendPoints[${idx}]`),
            ),
        };
    });

    const hiddenNodes: string[] = [];
    if (raw.hiddenNodes !== undefined) {
        if (!Array.isArray(raw.hiddenNodes)) {
            throw new Error(`Invalid layout field ${context}.hiddenNodes: expected string array.`);
        }
        for (let i = 0; i < raw.hiddenNodes.length; i += 1) {
            const id = raw.hiddenNodes[i];
            if (typeof id !== 'string') {
                throw new Error(
                    `Invalid layout field ${context}.hiddenNodes[${i}]: expected string.`,
                );
            }
            hiddenNodes.push(id);
        }
    }

    return {
        label,
        detailLevel: parseDetailLevel(raw.detailLevel, `${context}.detailLevel`),
        edgeMode: parseEdgeMode(raw.edgeMode, `${context}.edgeMode`),
        viewport: parseViewport(raw.viewport, `${context}.viewport`),
        nodes,
        notes,
        groups,
        edges,
        hiddenNodes,
    };
}

export function parseLayoutJson(raw: string): LayoutFile {
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`Invalid layout JSON: ${message}`, { cause: err });
    }

    if (!isPlainObject(parsed)) {
        throw new Error('Invalid layout JSON: root must be an object.');
    }

    if (parsed.version !== '1.0') {
        throw new Error('Unsupported or missing layout version: expected "1.0".');
    }

    let darkMode = true;
    if (parsed.darkMode !== undefined) {
        if (typeof parsed.darkMode !== 'boolean') {
            throw new Error('Invalid layout field darkMode: expected boolean.');
        }
        darkMode = parsed.darkMode;
    }

    let showGrid = true;
    if (parsed.showGrid !== undefined) {
        if (typeof parsed.showGrid !== 'boolean') {
            throw new Error('Invalid layout field showGrid: expected boolean.');
        }
        showGrid = parsed.showGrid;
    }

    let showLayers: boolean | undefined;
    if (parsed.showLayers !== undefined) {
        if (typeof parsed.showLayers !== 'boolean') {
            throw new Error('Invalid layout field showLayers: expected boolean.');
        }
        showLayers = parsed.showLayers;
    }

    if (!isPlainObject(parsed.views)) {
        throw new Error('Invalid layout field views: expected object.');
    }

    const views: Record<string, ViewLayout> = {};
    const viewEntries = Object.entries(parsed.views);
    if (viewEntries.length === 0) {
        throw new Error('Invalid layout field views: expected at least one view.');
    }
    for (const [viewId, rawView] of viewEntries) {
        setSafeProp(views, viewId, parseView(rawView, viewId));
    }

    let currentView: string;
    if (parsed.currentView === undefined) {
        currentView = Object.hasOwn(views, 'default') ? 'default' : viewEntries[0][0];
    } else if (typeof parsed.currentView === 'string' && parsed.currentView.length > 0) {
        currentView = parsed.currentView;
    } else {
        throw new Error('Invalid layout field currentView: expected non-empty string.');
    }

    if (!Object.hasOwn(views, currentView)) {
        throw new Error(`Invalid layout field currentView: unknown view "${currentView}".`);
    }

    const result: LayoutFile = {
        version: '1.0',
        darkMode,
        showGrid,
        currentView,
        views,
    };
    if (showLayers !== undefined) {
        result.showLayers = showLayers;
    }
    return result;
}

function sortJsonValue(value: unknown): unknown {
    if (Array.isArray(value)) {
        return value.map((item) => sortJsonValue(item));
    }
    if (isPlainObject(value)) {
        const sorted: Record<string, unknown> = {};
        const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
        for (const key of keys) {
            const entry = value[key];
            if (entry !== undefined) {
                setSafeProp(sorted, key, sortJsonValue(entry));
            }
        }
        return sorted;
    }
    return value;
}

export function serializeLayoutJson(layout: LayoutFile): string {
    return `${JSON.stringify(sortJsonValue(layout), null, 2)}\n`;
}
