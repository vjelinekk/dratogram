import { type DependencyList, type RefObject, useLayoutEffect, useRef } from 'react';
import type { Size } from '../geometry/bounds.js';

export interface UseElementSizeOptions {
    enabled?: boolean;
    deps?: DependencyList;
}

/** Measure an element synchronously in layout and subscribe to ResizeObserver updates. */
export function useElementSize<T extends HTMLElement>(
    ref: RefObject<T | null>,
    onSize: ((size: Size, element: T) => void) | undefined,
    options: UseElementSizeOptions = {},
): void {
    const { enabled = true, deps = [] } = options;
    const onSizeRef = useRef(onSize);
    useLayoutEffect(() => {
        onSizeRef.current = onSize;
    });

    useLayoutEffect(() => {
        if (!enabled) return undefined;
        const el = ref.current;
        if (!el || !onSizeRef.current) return undefined;

        const report = (): void => {
            onSizeRef.current?.({ width: el.offsetWidth, height: el.offsetHeight }, el);
        };

        report();

        if (typeof ResizeObserver === 'undefined') {
            return undefined;
        }
        const observer = new ResizeObserver(() => report());
        observer.observe(el);
        return () => observer.disconnect();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [ref, enabled, ...deps]);
}
