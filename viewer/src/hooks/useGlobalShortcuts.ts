import { useEffect, useLayoutEffect, useRef } from 'react';

export interface GlobalShortcutsOptions {
    enabled?: boolean;
    capture?: boolean;
    target?: 'window' | 'document';
}

/** Bind a global keydown listener with fresh handler ref and clean teardown. */
export function useGlobalShortcuts(
    onKeyDown: (event: KeyboardEvent) => void,
    options: GlobalShortcutsOptions = {},
): void {
    const { enabled = true, capture = false, target = 'window' } = options;
    const handlerRef = useRef(onKeyDown);
    useLayoutEffect(() => {
        handlerRef.current = onKeyDown;
    });

    useEffect(() => {
        if (!enabled) return undefined;

        const listener = (event: KeyboardEvent): void => {
            handlerRef.current(event);
        };

        const host: Window | Document = target === 'document' ? document : window;
        host.addEventListener('keydown', listener as EventListener, capture);
        return () => {
            host.removeEventListener('keydown', listener as EventListener, capture);
        };
    }, [enabled, capture, target]);
}
