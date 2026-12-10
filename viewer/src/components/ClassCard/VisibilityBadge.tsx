import React from 'react';
import type { Visibility } from '../../../../src/core/model/index.js';

function visibilityLabel(vis: Visibility): string | undefined {
    switch (vis) {
        case '+':
            return 'public';
        case '-':
            return 'private';
        case '#':
            return 'protected';
        case '~':
            return 'internal';
        default:
            return undefined;
    }
}

function visibilityClass(vis: Visibility): string {
    switch (vis) {
        case '+':
            return 'dg-vis dg-vis-public';
        case '-':
            return 'dg-vis dg-vis-private';
        case '#':
            return 'dg-vis dg-vis-protected';
        case '~':
            return 'dg-vis dg-vis-internal';
        default:
            return 'dg-vis';
    }
}

export interface VisibilityBadgeProps {
    visibility: Visibility;
}

/** Neutral visibility symbol (`+`/`-`/`#`/`~`) with instant CSS `.dg-vis-tooltip`. */
export const VisibilityBadge = React.memo(function VisibilityBadge({
    visibility,
}: VisibilityBadgeProps): React.ReactElement | null {
    if (!visibility) {
        return null;
    }
    const label = visibilityLabel(visibility);
    return (
        <span className={visibilityClass(visibility)} aria-label={label}>
            {visibility}
            {label ? <span className="dg-vis-tooltip">{label}</span> : null}
        </span>
    );
});
