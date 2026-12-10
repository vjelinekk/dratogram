import { useCallback, useEffect, useRef, useState } from 'react';

/** Manage temporary status toast message state with automatic timer cleanup. */
export function useToast(durationMs = 2600): {
    statusMessage: string | null;
    showToast: (message: string) => void;
} {
    const [statusMessage, setStatusMessage] = useState<string | null>(null);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const showToast = useCallback(
        (message: string) => {
            setStatusMessage(message);
            if (timerRef.current) {
                clearTimeout(timerRef.current);
            }
            timerRef.current = setTimeout(() => {
                setStatusMessage(null);
                timerRef.current = null;
            }, durationMs);
        },
        [durationMs],
    );

    useEffect(() => {
        return () => {
            if (timerRef.current) {
                clearTimeout(timerRef.current);
            }
        };
    }, []);

    return { statusMessage, showToast };
}
