export type HoveredTarget =
    | { kind: 'node'; nodeId: string; memberId: string | null }
    | { kind: 'group'; groupId: string }
    | { kind: 'edge'; edgeKey: string };

interface QueryableElement {
    closest?: (selector: string) => QueryableElement | null;
    getAttribute?: (name: string) => string | null;
    dataset?: Record<string, string | undefined>;
    parentElement?: QueryableElement | null;
}

function asQueryableElement(target: EventTarget | null): QueryableElement | null {
    if (!target || typeof target !== 'object') return null;
    const candidate = target as QueryableElement;
    if (typeof candidate.closest === 'function') return candidate;
    if (candidate.parentElement && typeof candidate.parentElement.closest === 'function') {
        return candidate.parentElement;
    }
    return null;
}

function readDataAttr(
    el: QueryableElement | null,
    datasetKey: string,
    attrName: string,
): string | null {
    if (!el) return null;
    const fromDataset = el.dataset?.[datasetKey];
    if (typeof fromDataset === 'string' && fromDataset.length > 0) return fromDataset;
    const fromAttr = typeof el.getAttribute === 'function' ? el.getAttribute(attrName) : null;
    return fromAttr && fromAttr.length > 0 ? fromAttr : null;
}

/**
 * Resolve a delegated `mouseover` event target inside the canvas viewport into
 * a single active hover target, `'preserve'` (inside a signature popover), or `null`.
 */
export function resolveHoveredTarget(
    target: EventTarget | null,
): HoveredTarget | 'preserve' | null {
    const el = asQueryableElement(target);
    if (!el || typeof el.closest !== 'function') return null;

    if (el.closest('[data-signature-popover]')) {
        return 'preserve';
    }

    const nodeEl = el.closest('[data-node-id]');
    const nodeId = readDataAttr(nodeEl, 'nodeId', 'data-node-id');
    if (nodeId) {
        const methodEl = el.closest('[data-method-id]');
        const memberId = readDataAttr(methodEl, 'methodId', 'data-method-id');
        return { kind: 'node', nodeId, memberId };
    }

    if (el.closest('.dg-group-header, .dg-group-collapsed')) {
        const groupEl = el.closest('[data-group-id]');
        const groupId = readDataAttr(groupEl, 'groupId', 'data-group-id');
        if (groupId) {
            return { kind: 'group', groupId };
        }
    }

    const edgeEl = el.closest('[data-edge-key]');
    const edgeKey = readDataAttr(edgeEl, 'edgeKey', 'data-edge-key');
    if (edgeKey) {
        return { kind: 'edge', edgeKey };
    }

    return null;
}

/** Structural equality comparison for `HoveredTarget | null` to avoid redundant state updates. */
export function isSameHoveredTarget(a: HoveredTarget | null, b: HoveredTarget | null): boolean {
    if (a === b) return true;
    if (!a || !b || a.kind !== b.kind) return false;
    if (a.kind === 'node' && b.kind === 'node') {
        return a.nodeId === b.nodeId && a.memberId === b.memberId;
    }
    if (a.kind === 'group' && b.kind === 'group') {
        return a.groupId === b.groupId;
    }
    if (a.kind === 'edge' && b.kind === 'edge') {
        return a.edgeKey === b.edgeKey;
    }
    return false;
}
