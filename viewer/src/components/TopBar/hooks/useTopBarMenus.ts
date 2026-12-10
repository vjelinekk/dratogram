import { useCallback, useRef, useState } from 'react';
import { useClickOutside } from '../../../hooks/useClickOutside.js';
import { useGlobalShortcuts } from '../../../hooks/useGlobalShortcuts.js';

export type OpenTopBarMenu = 'views' | 'visibility' | 'export' | null;

/** Popover menu state, outside-click dismissal, Escape handling, and inline form drafts for TopBar. */
export function useTopBarMenus() {
    const [openMenu, setOpenMenu] = useState<OpenTopBarMenu>(null);
    const [newViewLabel, setNewViewLabel] = useState('');
    const [renamingViewId, setRenamingViewId] = useState<string | null>(null);
    const [renameDraft, setRenameDraft] = useState('');
    const [visFilter, setVisFilter] = useState('');

    const topbarRef = useRef<HTMLElement | null>(null);
    const fileInputRef = useRef<HTMLInputElement | null>(null);

    const closeMenu = useCallback(() => {
        setOpenMenu(null);
        setRenamingViewId(null);
    }, []);

    const toggleMenu = useCallback((menu: Exclude<OpenTopBarMenu, null>) => {
        setOpenMenu((prev) => (prev === menu ? null : menu));
        setRenamingViewId(null);
    }, []);

    const startRename = useCallback((viewId: string, currentLabel: string) => {
        setRenamingViewId(viewId);
        setRenameDraft(currentLabel);
    }, []);

    const cancelRename = useCallback(() => {
        setRenamingViewId(null);
    }, []);

    useClickOutside(topbarRef, Boolean(openMenu), closeMenu);

    const handleEscape = useCallback(
        (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                closeMenu();
            }
        },
        [closeMenu],
    );
    useGlobalShortcuts(handleEscape, { enabled: Boolean(openMenu), target: 'document' });

    return {
        openMenu,
        newViewLabel,
        setNewViewLabel,
        renamingViewId,
        renameDraft,
        setRenameDraft,
        visFilter,
        setVisFilter,
        topbarRef,
        fileInputRef,
        toggleMenu,
        closeMenu,
        startRename,
        cancelRename,
    };
}
