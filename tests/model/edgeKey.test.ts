import { describe, expect, it } from 'vitest';
import { assignEdgeKeys, formatEndpoint } from '../../src/core/model/edgeKey.js';
import {
    resolveHeaderColor,
    STATUS_COLORS_DARK,
    STATUS_COLORS_LIGHT,
} from '../../src/core/model/status.js';
import type { Edge } from '../../src/core/model/types.js';

describe('edgeKey', () => {
    it('uses plain source->target when edge pair is unique', () => {
        const e1: Edge = {
            from: { nodeId: 'A', memberId: 'run' },
            to: { nodeId: 'B', memberId: 'save' },
            style: 'solid',
            direction: 'forward',
        };
        expect(assignEdgeKeys([e1]).get(e1)).toBe('A.run->B.save');
        expect(formatEndpoint('A', 'run')).toBe('A.run');
        expect(formatEndpoint('A')).toBe('A');
    });

    it('disambiguates parallel edges using explicit id, kind+label slug, or ordinal', () => {
        const e1: Edge = {
            from: { nodeId: 'A' },
            to: { nodeId: 'B' },
            style: 'dashed',
            direction: 'forward',
            kind: 'uses',
            label: 'DI',
        };
        const e2: Edge = {
            from: { nodeId: 'A' },
            to: { nodeId: 'B' },
            style: 'solid',
            direction: 'forward',
            id: 'custom-call',
            label: 'Calls',
        };
        const e3: Edge = {
            from: { nodeId: 'A' },
            to: { nodeId: 'B' },
            style: 'dashed',
            direction: 'forward',
            kind: 'uses',
            label: 'DI',
        };
        const keys = assignEdgeKeys([e1, e2, e3]);
        expect(keys.get(e1)).toBe('A->B#uses-di');
        expect(keys.get(e2)).toBe('A->B#custom-call');
        expect(keys.get(e3)).toBe('A->B#uses-di-2');
    });

    it('falls back to "edge" slug and normalizes diacritics on parallel edges without id', () => {
        const e1: Edge = {
            from: { nodeId: 'A' },
            to: { nodeId: 'B' },
            style: 'solid',
            direction: 'forward',
        };
        const e2: Edge = {
            from: { nodeId: 'A' },
            to: { nodeId: 'B' },
            style: 'solid',
            direction: 'forward',
        };
        const e3: Edge = {
            from: { nodeId: 'A' },
            to: { nodeId: 'B' },
            style: 'solid',
            direction: 'forward',
            label: 'Uloží objednávku',
        };
        const keys = assignEdgeKeys([e1, e2, e3]);
        expect(keys.get(e1)).toBe('A->B#edge');
        expect(keys.get(e2)).toBe('A->B#edge-2');
        expect(keys.get(e3)).toBe('A->B#ulozi-objednavku');
    });

    it('resolves spec status colors and honors custom hex override', () => {
        expect(resolveHeaderColor('unchanged', undefined, true)).toBe('#2C364B');
        expect(resolveHeaderColor('changed', undefined, true)).toBe('#B45309');
        expect(resolveHeaderColor('proposed', undefined, true)).toBe('#6D28D9');
        expect(resolveHeaderColor('new', undefined, true)).toBe('#1E8E5A');
        expect(resolveHeaderColor('removed', undefined, true)).toBe('#B91C1C');
        expect(resolveHeaderColor('reference', undefined, true)).toBe('#475569');
        expect(resolveHeaderColor('unchanged', '#123456', true)).toBe('#123456');
        expect(resolveHeaderColor('unchanged', '#123456', false)).toBe('#123456');
        expect(resolveHeaderColor('changed', undefined, false)).toBe(STATUS_COLORS_LIGHT.changed);
        expect(STATUS_COLORS_DARK.unchanged).toBe('#2C364B');
    });
});
