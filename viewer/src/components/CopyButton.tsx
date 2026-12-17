import React from 'react';

export interface CopyButtonProps {
    text: string;
    copyKey: string;
    label: string;
    copied: boolean;
    onCopy: (key: string, text: string) => void;
    className?: string;
}

/** Compact one-click copy icon button that isolates pointer/click events from canvas interactions. */
export const CopyButton = React.memo(function CopyButton({
    text,
    copyKey,
    label,
    copied,
    onCopy,
    className,
}: CopyButtonProps): React.ReactElement {
    const classes = ['dg-copy-btn', copied ? 'is-copied' : '', className ?? '']
        .filter(Boolean)
        .join(' ');

    return (
        <button
            type="button"
            className={classes}
            title={copied ? 'Zkopírováno' : label}
            aria-label={label}
            onPointerDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
                e.stopPropagation();
                onCopy(copyKey, text);
            }}
        >
            {copied ? (
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path
                        d="M3.2 8.4 6.5 11.7 12.8 4.5"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    />
                </svg>
            ) : (
                <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <rect
                        x="5.5"
                        y="5.5"
                        width="8"
                        height="8"
                        rx="1.5"
                        stroke="currentColor"
                        strokeWidth="1.4"
                    />
                    <path
                        d="M10.5 5.5V3.8A1.3 1.3 0 0 0 9.2 2.5H3.8A1.3 1.3 0 0 0 2.5 3.8v5.4a1.3 1.3 0 0 0 1.3 1.3h1.7"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinecap="round"
                    />
                </svg>
            )}
        </button>
    );
});
