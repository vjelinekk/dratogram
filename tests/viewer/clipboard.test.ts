import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyTextToClipboard } from '../../viewer/src/state/clipboard.js';

describe('copyTextToClipboard', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('uses navigator.clipboard.writeText when available', async () => {
        const writeText = vi.fn().mockResolvedValue(undefined);
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        await copyTextToClipboard('OrderFacade');
        expect(writeText).toHaveBeenCalledWith('OrderFacade');
    });

    it('falls back to document.execCommand("copy") when clipboard API rejects on file://', async () => {
        const writeText = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
        const textarea = {
            value: '',
            style: {} as Record<string, string>,
            setAttribute: vi.fn(),
            select: vi.fn(),
            remove: vi.fn(),
        };
        const execCommand = vi.fn().mockReturnValue(true);
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        vi.stubGlobal('document', {
            createElement: vi.fn().mockReturnValue(textarea),
            body: { appendChild: vi.fn() },
            execCommand,
        });

        await copyTextToClipboard('createOrder');
        expect(textarea.value).toBe('createOrder');
        expect(execCommand).toHaveBeenCalledWith('copy');
        expect(textarea.remove).toHaveBeenCalled();
    });

    it('throws a Czech error message when neither clipboard API nor execCommand succeeds', async () => {
        vi.stubGlobal('navigator', {});
        vi.stubGlobal('document', undefined);
        await expect(copyTextToClipboard('foo')).rejects.toThrow(/Kopírování do schránky/);
    });
});
