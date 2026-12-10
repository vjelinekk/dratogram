import { type RefObject, useEffect, useLayoutEffect, useRef } from 'react';

/** Invoke callback when a pointerdown event lands outside the target element. */
export function useClickOutside<T extends HTMLElement>(
    ref: RefObject<T | null>,
    enabled: boolean,
    onOutside: (event: PointerEvent) => void,
): void {
    const handlerRef = useRef(onOutside);
    useLayoutEffect(() => {
        handlerRef.current = onOutside;
    });

    useEffect(() => {
        if (!enabled) return undefined;

        const handlePointerDown = (event: PointerEvent): void => {
            if (ref.current && !ref.current.contains(event.target as Node)) {
                handlerRef.current(event);
            }
        };

        document.addEventListener('pointerdown', handlePointerDown);
        return () => document.removeEventListener('pointerdown', handlePointerDown);
    }, [ref, enabled]);
}
