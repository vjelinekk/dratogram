/** Copy plain text to the system clipboard with an offline `file://` execCommand fallback. */
export async function copyTextToClipboard(text: string): Promise<void> {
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
