import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { mergeLayout } from '../../../../../src/core/layout/merge.js';
import { serializeLayoutJson } from '../../../../../src/core/layout/schema.js';
import type { Diagram, LayoutFile, ViewerPayload } from '../../../../../src/core/model/types.js';
import {
    type DraftSessionState,
    advanceDraftSession,
    canUseFileSystemAccess,
    getSafeStorage,
    makeDraftStorageKey,
    safeClearDraft,
    safeReadDraft,
    safeWriteDraft,
    shouldPersistDraft,
} from '../../../state/persistence.js';

const DEV_FALLBACK_DIAGRAM: Diagram = {
    kind: 'classes',
    title: 'dratogram viewer (dev)',
    classes: [
        {
            id: 'OrderFacade',
            title: 'OrderFacade',
            kind: 'service',
            status: 'changed',
            file: 'src/Order/OrderFacade.php',
            props: [{ visibility: '-', name: 'orderRepo', type: 'OrderRepository' }],
            methods: [
                {
                    id: 'createOrder',
                    visibility: '+',
                    name: 'createOrder',
                    params: 'dto: OrderDto',
                    returnType: 'Order',
                    status: 'new',
                    tag: 'NOVÁ',
                    note: 'Zakládá objednávku včetně položek.',
                },
                {
                    id: 'cancelOrder',
                    visibility: '+',
                    name: 'cancelOrder',
                    params: 'id: int',
                    returnType: 'void',
                    status: 'changed',
                    tag: 'ZMĚNA',
                },
            ],
            note: 'Hlavní vstupní bod pro správu objednávek.',
        },
        {
            id: 'OrderRepository',
            title: 'OrderRepository',
            kind: 'repository',
            status: 'unchanged',
            file: 'src/Order/OrderRepository.php',
            props: [],
            methods: [
                {
                    id: 'save',
                    visibility: '+',
                    name: 'save',
                    params: 'order: Order',
                    returnType: 'void',
                },
            ],
        },
    ],
    pages: [],
    edges: [
        {
            from: { nodeId: 'OrderFacade', memberId: 'createOrder' },
            to: { nodeId: 'OrderRepository', memberId: 'save' },
            style: 'solid',
            direction: 'forward',
            label: 'uloží objednávku',
            status: 'new',
        },
    ],
    groups: [
        {
            id: 'obchod',
            title: 'Obchodní logika',
            color: '#3B4761',
            members: ['OrderFacade', 'OrderRepository'],
        },
    ],
    notes: [
        {
            id: 'legenda',
            title: 'Legenda',
            content:
                '**Stavy tříd**\n- oranžová: mění se\n- zelená: nová třída\n- břidlicová: beze změny',
        },
    ],
};

const DEV_FALLBACK_LAYOUT: LayoutFile = {
    version: '1.0',
    darkMode: true,
    showGrid: true,
    currentView: 'default',
    views: {
        default: {
            label: 'Výchozí',
            detailLevel: 'all',
            edgeMode: 'all',
            viewport: { x: 0, y: 0, zoom: 1 },
            nodes: { OrderFacade: { x: 80, y: 120 }, OrderRepository: { x: 540, y: 140 } },
            notes: { legenda: { x: 860, y: 100, width: 250 } },
            groups: { obchod: { collapsed: false } },
            edges: {},
            hiddenNodes: [],
        },
    },
};

function createDevFallbackPayload(): ViewerPayload {
    return {
        diagram: structuredClone(DEV_FALLBACK_DIAGRAM),
        layout: structuredClone(DEV_FALLBACK_LAYOUT),
        newNodesByView: {},
        assets: {},
        suggestedLayoutFilename: 'diagram.dg.layout.json',
    };
}

function readEmbeddedPayload(): ViewerPayload {
    const el = document.getElementById('dratogram-data');
    if (!el || !el.textContent) {
        return createDevFallbackPayload();
    }
    try {
        return JSON.parse(el.textContent) as ViewerPayload;
    } catch {
        return createDevFallbackPayload();
    }
}

function useDraftStorageSync(
    layout: LayoutFile,
    baselineJson: string,
    draftKey: string,
    draftSession: DraftSessionState,
): () => void {
    const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const clearPendingDraftWrite = useCallback(() => {
        if (draftTimerRef.current) {
            clearTimeout(draftTimerRef.current);
            draftTimerRef.current = null;
        }
    }, []);

    useEffect(() => clearPendingDraftWrite, [clearPendingDraftWrite]);

    useEffect(() => {
        if (!shouldPersistDraft(draftSession)) return;
        clearPendingDraftWrite();
        draftTimerRef.current = setTimeout(() => {
            const storage = getSafeStorage();
            if (serializeLayoutJson(layout) === baselineJson) {
                safeClearDraft(storage, draftKey);
            } else {
                safeWriteDraft(storage, draftKey, layout);
            }
            draftTimerRef.current = null;
        }, 250);
    }, [layout, baselineJson, draftKey, draftSession, clearPendingDraftWrite]);

    return clearPendingDraftWrite;
}

function useDraftRecoveryHandlers(params: {
    diagram: Diagram;
    draftKey: string;
    draftSession: DraftSessionState;
    setDraftSession: React.Dispatch<React.SetStateAction<DraftSessionState>>;
    setLayout: React.Dispatch<React.SetStateAction<LayoutFile>>;
    setNewNodesByView: React.Dispatch<React.SetStateAction<Record<string, string[]>>>;
    onClearSelection: () => void;
    showToast: (message: string) => void;
}) {
    const {
        diagram,
        draftKey,
        draftSession,
        setDraftSession,
        setLayout,
        setNewNodesByView,
        onClearSelection,
        showToast,
    } = params;

    const handleRestoreDraft = useCallback(async () => {
        if (!draftSession.pendingDraft) return;
        try {
            const merged = await mergeLayout(diagram, draftSession.pendingDraft);
            setDraftSession((prev) => advanceDraftSession(prev, 'structural'));
            setLayout(merged.layout);
            setNewNodesByView((prev) => ({ ...prev, ...merged.newNodesByView }));
            onClearSelection();
            showToast('Lokální úpravy obnoveny');
        } catch {
            safeClearDraft(getSafeStorage(), draftKey);
            setDraftSession((prev) => advanceDraftSession(prev, 'discard'));
            showToast('Koncept nebylo možné obnovit');
        }
    }, [
        draftSession.pendingDraft,
        diagram,
        draftKey,
        setDraftSession,
        setLayout,
        setNewNodesByView,
        onClearSelection,
        showToast,
    ]);

    const handleDiscardDraft = useCallback(() => {
        safeClearDraft(getSafeStorage(), draftKey);
        setDraftSession((prev) => advanceDraftSession(prev, 'discard'));
        showToast('Lokální úpravy zahozeny');
    }, [draftKey, setDraftSession, showToast]);

    return { handleRestoreDraft, handleDiscardDraft };
}

function useViewLayoutUpdaters(
    setLayout: React.Dispatch<React.SetStateAction<LayoutFile>>,
    setDraftSession: React.Dispatch<React.SetStateAction<DraftSessionState>>,
) {
    const applyActiveViewUpdate = useCallback(
        (
            updater: (prev: LayoutFile['views'][string]) => LayoutFile['views'][string],
            markStructuralEdit: boolean,
        ) => {
            if (markStructuralEdit) {
                setDraftSession((prev) => advanceDraftSession(prev, 'structural'));
            }
            setLayout((prev) => {
                const key = prev.views[prev.currentView]
                    ? prev.currentView
                    : Object.keys(prev.views)[0];
                const current = prev.views[key];
                if (!current) return prev;
                return { ...prev, views: { ...prev.views, [key]: updater(current) } };
            });
        },
        [setLayout, setDraftSession],
    );

    const mutateLayout = useCallback(
        (updater: (prev: LayoutFile) => LayoutFile) => {
            setDraftSession((prev) => advanceDraftSession(prev, 'structural'));
            setLayout(updater);
        },
        [setLayout, setDraftSession],
    );

    const updateActiveView = useCallback(
        (updater: (prev: LayoutFile['views'][string]) => LayoutFile['views'][string]) => {
            applyActiveViewUpdate(updater, true);
        },
        [applyActiveViewUpdate],
    );

    return { applyActiveViewUpdate, mutateLayout, updateActiveView };
}

/** Own embedded payload parsing, layout document state, dirty tracking, and draft recovery. */
export function useLayoutDocument(params: {
    showToast: (message: string) => void;
    onClearSelection: () => void;
}) {
    const { showToast, onClearSelection } = params;
    const [payload] = useState<ViewerPayload>(() => readEmbeddedPayload());
    const draftKey = useMemo(
        () => makeDraftStorageKey(payload.suggestedLayoutFilename, payload.diagram.title),
        [payload.suggestedLayoutFilename, payload.diagram.title],
    );
    const bakedSerialized = useMemo(() => serializeLayoutJson(payload.layout), [payload.layout]);

    const [layout, setLayout] = useState<LayoutFile>(() => payload.layout);
    const [newNodesByView, setNewNodesByView] = useState<Record<string, string[]>>(
        () => payload.newNodesByView ?? {},
    );
    const [baselineJson, setBaselineJson] = useState<string>(() => bakedSerialized);
    const [draftSession, setDraftSession] = useState<DraftSessionState>(() => {
        const draft = safeReadDraft(getSafeStorage(), draftKey);
        const pendingDraft = draft && serializeLayoutJson(draft) !== bakedSerialized ? draft : null;
        return { pendingDraft, hasStructuralEdit: false };
    });

    const canUseFsaa = useMemo(
        () => typeof window !== 'undefined' && canUseFileSystemAccess(window),
        [],
    );
    const activeViewId = layout.views[layout.currentView]
        ? layout.currentView
        : Object.keys(layout.views)[0];
    const activeView = layout.views[activeViewId];
    const isDirty = useMemo(
        () => serializeLayoutJson(layout) !== baselineJson,
        [layout, baselineJson],
    );

    useEffect(() => {
        document.documentElement.setAttribute('data-theme', layout.darkMode ? 'dark' : 'light');
    }, [layout.darkMode]);

    const clearPendingDraftWrite = useDraftStorageSync(
        layout,
        baselineJson,
        draftKey,
        draftSession,
    );
    const updaters = useViewLayoutUpdaters(setLayout, setDraftSession);
    const draftHandlers = useDraftRecoveryHandlers({
        diagram: payload.diagram,
        draftKey,
        draftSession,
        setDraftSession,
        setLayout,
        setNewNodesByView,
        onClearSelection,
        showToast,
    });

    return {
        payload,
        draftKey,
        layout,
        setLayout,
        newNodesByView,
        setNewNodesByView,
        setBaselineJson,
        setDraftSession,
        pendingDraft: draftSession.pendingDraft,
        activeViewId,
        activeView,
        isDirty,
        canUseFsaa,
        clearPendingDraftWrite,
        ...updaters,
        ...draftHandlers,
    };
}
