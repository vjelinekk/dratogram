import { describe, expect, it } from 'vitest';
import { isSameHoveredTarget, resolveHoveredTarget } from '../../viewer/src/state/hoverTarget.js';

function makeFakeElement(matches: Record<string, { dataset?: Record<string, string> }>): Element {
    return {
        closest(selector: string) {
            return matches[selector] ?? null;
        },
    } as unknown as Element;
}

describe('resolveHoveredTarget', () => {
    it('returns "preserve" inside an open signature popover', () => {
        const el = makeFakeElement({ '[data-signature-popover]': {} });
        expect(resolveHoveredTarget(el)).toBe('preserve');
    });

    it('resolves method row inside class card with priority over card itself', () => {
        const el = makeFakeElement({
            '[data-method-id]': { dataset: { methodId: 'createOrder' } },
            '[data-node-id]': { dataset: { nodeId: 'App.OrderFacade' } },
        });
        expect(resolveHoveredTarget(el)).toEqual({
            kind: 'node',
            nodeId: 'App.OrderFacade',
            memberId: 'createOrder',
        });
    });

    it('resolves node, group hover handle, and edge targets', () => {
        expect(
            resolveHoveredTarget(
                makeFakeElement({ '[data-node-id]': { dataset: { nodeId: 'PageA' } } }),
            ),
        ).toEqual({ kind: 'node', nodeId: 'PageA', memberId: null });

        expect(
            resolveHoveredTarget(
                makeFakeElement({
                    '.dg-group-header, .dg-group-collapsed': {},
                    '[data-group-id]': { dataset: { groupId: 'billing' } },
                }),
            ),
        ).toEqual({ kind: 'group', groupId: 'billing' });

        expect(
            resolveHoveredTarget(
                makeFakeElement({ '[data-edge-key]': { dataset: { edgeKey: 'A->B#0' } } }),
            ),
        ).toEqual({ kind: 'edge', edgeKey: 'A->B#0' });
    });

    it('returns null for empty canvas, expanded group interior, HUD, or non-element targets', () => {
        expect(resolveHoveredTarget(makeFakeElement({}))).toBeNull();
        expect(
            resolveHoveredTarget(
                makeFakeElement({ '[data-group-id]': { dataset: { groupId: 'billing' } } }),
            ),
        ).toBeNull();
        expect(resolveHoveredTarget(null)).toBeNull();
    });

    it('compares hovered targets accurately with isSameHoveredTarget', () => {
        expect(
            isSameHoveredTarget(
                { kind: 'node', nodeId: 'A', memberId: 'm1' },
                { kind: 'node', nodeId: 'A', memberId: 'm1' },
            ),
        ).toBe(true);
        expect(
            isSameHoveredTarget(
                { kind: 'node', nodeId: 'A', memberId: 'm1' },
                { kind: 'node', nodeId: 'A', memberId: null },
            ),
        ).toBe(false);
        expect(
            isSameHoveredTarget({ kind: 'group', groupId: 'g1' }, { kind: 'group', groupId: 'g1' }),
        ).toBe(true);
        expect(
            isSameHoveredTarget({ kind: 'edge', edgeKey: 'e1' }, { kind: 'edge', edgeKey: 'e2' }),
        ).toBe(false);
        expect(isSameHoveredTarget(null, null)).toBe(true);
    });
});
