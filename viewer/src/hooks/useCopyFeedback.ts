import { useCallback, useEffect, useRef, useState } from 'react';
import { copyTextToClipboard } from '../state/clipboard.js';

/** Manage clipboard copying with temporary checkmark key state and toast notifications. */
export function useCopyFeedback(
    showToast: (message: string) => void,
    durationMs = 1200,
): {
    copiedKey: string | null;
    copyText: (key: string, text: string) => void;
} {
    const [copiedKey, setCopiedKey] = useState<string | null>(null);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const copyText = useCallback(
        (key: string, text: string) => {
            void copyTextToClipboard(text)
                .then(() => {
                    setCopiedKey(key);
                    if (timerRef.current) {
                        clearTimeout(timerRef.current);
                    }
                    timerRef.current = setTimeout(() => {
                        setCopiedKey(null);
                        timerRef.current = null;
                    }, durationMs);
                    showToast(`Zkopírováno: ${text}`);
                })
                .catch((err: unknown) => {
                    showToast(
                        err instanceof Error ? err.message : 'Kopírování do schránky selhalo.',
                    );
                });
        },
        [durationMs, showToast],
    );

    useEffect(() => {
        return () => {
            if (timerRef.current) {
                clearTimeout(timerRef.current);
            }
        };
    }, []);

    return { copiedKey, copyText };
}
