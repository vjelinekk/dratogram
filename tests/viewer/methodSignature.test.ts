import { describe, expect, it } from 'vitest';
import {
    computePopoverPosition,
    shouldKeepMethodPopoverOpen,
    splitMethodParams,
} from '../../viewer/src/geometry/methodSignature.js';

describe('splitMethodParams', () => {
    it('returns empty array for empty or whitespace params', () => {
        expect(splitMethodParams('')).toEqual([]);
        expect(splitMethodParams('   ')).toEqual([]);
    });

    it('splits top-level params while preserving nested generics, callbacks, tuples, and quoted commas', () => {
        const raw =
            "map: Map<string, Array<[k: string, v: number]>>, cb: (a: int, b: string) => void, sep: ',' = ',', opts: { a: number, b: string }";
        expect(splitMethodParams(raw)).toEqual([
            'map: Map<string, Array<[k: string, v: number]>>',
            'cb: (a: int, b: string) => void',
            "sep: ',' = ','",
            'opts: { a: number, b: string }',
        ]);
    });
});

describe('computePopoverPosition', () => {
    it('places popover below anchor when space permits and reports placement', () => {
        const pos = computePopoverPosition(
            { left: 100, top: 200, right: 400, bottom: 224, width: 300, height: 24 },
            { width: 360, height: 140 },
            { width: 1280, height: 800 },
        );
        expect(pos).toEqual({ left: 100, top: 230, placement: 'below' });
    });

    it('flips above anchor near bottom edge and clamps horizontally near right edge', () => {
        const pos = computePopoverPosition(
            { left: 1050, top: 720, right: 1250, bottom: 744, width: 200, height: 24 },
            { width: 360, height: 140 },
            { width: 1280, height: 800 },
        );
        expect(pos).toEqual({
            left: 1280 - 360 - 12,
            top: 720 - 140 - 6,
            placement: 'above',
        });
    });

    it('clamps to margin when viewport is smaller than popover', () => {
        const pos = computePopoverPosition(
            { left: 10, top: 20, right: 200, bottom: 44, width: 190, height: 24 },
            { width: 400, height: 300 },
            { width: 320, height: 240 },
        );
        expect(pos.left).toBe(12);
        expect(pos.top).toBe(12);
    });
});

describe('shouldKeepMethodPopoverOpen', () => {
    const active = { nodeId: 'OrderFacade', methodId: 'createOrder' };

    it('keeps popover open while pointer is inside popover or back on the active method row', () => {
        expect(shouldKeepMethodPopoverOpen(active, true, null)).toBe(true);
        expect(
            shouldKeepMethodPopoverOpen(active, false, {
                kind: 'node',
                nodeId: 'OrderFacade',
                memberId: 'createOrder',
            }),
        ).toBe(true);
    });

    it('allows closing once pointer left popover and is not on the active method row', () => {
        expect(shouldKeepMethodPopoverOpen(active, false, null)).toBe(false);
        expect(
            shouldKeepMethodPopoverOpen(active, false, {
                kind: 'node',
                nodeId: 'OrderFacade',
                memberId: 'otherMethod',
            }),
        ).toBe(false);
    });
});
