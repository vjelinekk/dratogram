import type { Edge } from './types.js';

/** Format an edge endpoint as `nodeId` or `nodeId.memberId`. */
export function formatEndpoint(nodeId: string, memberId?: string): string {
    return memberId && memberId.length > 0 ? `${nodeId}.${memberId}` : nodeId;
}

function toAsciiSlug(input: string): string {
    return input
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function resolveCandidateSlug(edge: Edge): string {
    const explicitId = edge.id?.trim();
    if (explicitId) {
        return explicitId;
    }
    const combined = [edge.kind, edge.label]
        .filter((part): part is string => Boolean(part && part.trim().length > 0))
        .join('-');
    const slug = toAsciiSlug(combined);
    return slug.length > 0 ? slug : 'edge';
}

/** Assign deterministic, collision-free layout keys for each edge. */
export function assignEdgeKeys(edges: Edge[]): Map<Edge, string> {
    const result = new Map<Edge, string>();
    const grouped = new Map<string, Edge[]>();

    for (const edge of edges) {
        const from = formatEndpoint(edge.from.nodeId, edge.from.memberId);
        const to = formatEndpoint(edge.to.nodeId, edge.to.memberId);
        const base = `${from}->${to}`;
        const list = grouped.get(base);
        if (list) {
            list.push(edge);
        } else {
            grouped.set(base, [edge]);
        }
    }

    for (const [base, group] of grouped) {
        if (group.length === 1) {
            result.set(group[0], base);
            continue;
        }

        const usedSlugs = new Set<string>();
        for (const edge of group) {
            const candidate = resolveCandidateSlug(edge);
            let finalSlug = candidate;
            if (usedSlugs.has(finalSlug)) {
                let ordinal = 2;
                while (usedSlugs.has(`${candidate}-${ordinal}`)) {
                    ordinal += 1;
                }
                finalSlug = `${candidate}-${ordinal}`;
            }
            usedSlugs.add(finalSlug);
            result.set(edge, `${base}#${finalSlug}`);
        }
    }

    return result;
}
