import type { StatusKind } from './types.js';

export const STATUS_COLORS_DARK: Record<StatusKind, string> = {
    unchanged: '#2C364B',
    changed: '#B45309',
    new: '#1E8E5A',
    proposed: '#6D28D9',
    removed: '#B91C1C',
    reference: '#475569',
};

export const STATUS_COLORS_LIGHT: Record<StatusKind, string> = {
    unchanged: '#334155',
    changed: '#B45309',
    new: '#1E8E5A',
    proposed: '#6D28D9',
    removed: '#B91C1C',
    reference: '#64748B',
};

/** Resolve card header color from custom color override or status palette. */
export function resolveHeaderColor(
    status: StatusKind,
    customColor: string | undefined,
    darkMode: boolean,
): string {
    if (customColor !== undefined && customColor.trim().length > 0) {
        return customColor;
    }
    const palette = darkMode ? STATUS_COLORS_DARK : STATUS_COLORS_LIGHT;
    return palette[status] ?? palette.unchanged;
}
