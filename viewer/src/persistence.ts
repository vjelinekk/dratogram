import {
  parseLayoutJson,
  serializeLayoutJson,
  setSafeProp,
} from '../../src/core/layout/schema.js';
import { assignEdgeKeys } from '../../src/core/model/edgeKey.js';
import type { Diagram, LayoutFile, ViewLayout } from '../../src/core/model/types.js';

export type WindowForFsaa = Pick<Window, 'location' | 'isSecureContext'> & {
  showSaveFilePicker?: unknown;
};

interface SaveFilePickerWritable {
  write(data: string): Promise<void>;
  close(): Promise<void>;
}

interface SaveFilePickerHandle {
  createWritable(): Promise<SaveFilePickerWritable>;
}

interface WindowWithSavePicker extends WindowForFsaa {
  showSaveFilePicker?: (options?: {
    suggestedName?: string;
    types?: Array<{
      description?: string;
      accept: Record<string, string[]>;
    }>;
  }) => Promise<SaveFilePickerHandle>;
}

export function canUseFileSystemAccess(win: WindowForFsaa): boolean {
  if (!win || !win.location) {
    return false;
  }
  const protocol = (win.location.protocol ?? '').toLowerCase();
  if (protocol === 'file:') {
    return false;
  }
  if (protocol !== 'http:' && protocol !== 'https:') {
    return false;
  }
  return Boolean(win.isSecureContext) && typeof win.showSaveFilePicker === 'function';
}

export function getSafeStorage(): Storage | null {
  try {
    if (typeof globalThis.window === 'undefined') {
      return null;
    }
    return globalThis.window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function makeDraftStorageKey(suggestedFilename: string, diagramTitle: string): string {
  return `dratogram:draft:${suggestedFilename}:${diagramTitle}`;
}

export function safeReadDraft(storage: Storage | null, key: string): LayoutFile | null {
  if (!storage) {
    return null;
  }
  try {
    const raw = storage.getItem(key);
    if (!raw) {
      return null;
    }
    return parseLayoutJson(raw);
  } catch {
    return null;
  }
}

export function safeWriteDraft(
  storage: Storage | null,
  key: string,
  layout: LayoutFile,
): boolean {
  if (!storage) {
    return false;
  }
  try {
    const json = serializeLayoutJson(layout);
    storage.setItem(key, json);
    return true;
  } catch {
    return false;
  }
}

export function safeClearDraft(storage: Storage | null, key: string): boolean {
  if (!storage) {
    return false;
  }
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export interface DraftSessionState {
  pendingDraft: LayoutFile | null;
  hasStructuralEdit: boolean;
}

export type DraftSessionEvent = 'viewport' | 'structural' | 'discard' | 'saved';

export function advanceDraftSession(
  state: DraftSessionState,
  event: DraftSessionEvent,
): DraftSessionState {
  if (event === 'viewport') {
    return state;
  }
  if (event === 'discard' || event === 'saved') {
    return {
      pendingDraft: null,
      hasStructuralEdit: false,
    };
  }
  return {
    pendingDraft: null,
    hasStructuralEdit: true,
  };
}

export function shouldPersistDraft(state: DraftSessionState): boolean {
  return state.hasStructuralEdit && state.pendingDraft === null;
}

export function pruneLayoutForExport(layout: LayoutFile, diagram: Diagram): LayoutFile {
  const validNodeIds = new Set<string>([
    ...diagram.classes.map((cls) => cls.id),
    ...diagram.pages.map((page) => page.id),
  ]);
  const validNoteIds = new Set<string>(diagram.notes.map((note) => note.id));
  const validGroupIds = new Set<string>(diagram.groups.map((group) => group.id));
  const validEdgeKeys = new Set<string>(assignEdgeKeys(diagram.edges).values());

  const prunedViews: Record<string, ViewLayout> = {};

  for (const [viewId, view] of Object.entries(layout.views)) {
    const nodes: ViewLayout['nodes'] = {};
    for (const [nodeId, pos] of Object.entries(view.nodes)) {
      if (validNodeIds.has(nodeId)) {
        setSafeProp(nodes, nodeId, { x: pos.x, y: pos.y });
      }
    }

    const notes: ViewLayout['notes'] = {};
    for (const [noteId, notePos] of Object.entries(view.notes)) {
      if (validNoteIds.has(noteId)) {
        setSafeProp(
          notes,
          noteId,
          notePos.width !== undefined
            ? { x: notePos.x, y: notePos.y, width: notePos.width }
            : { x: notePos.x, y: notePos.y },
        );
      }
    }

    const groups: ViewLayout['groups'] = {};
    for (const [groupId, groupState] of Object.entries(view.groups)) {
      if (validGroupIds.has(groupId)) {
        setSafeProp(groups, groupId, { collapsed: groupState.collapsed });
      }
    }

    const edges: ViewLayout['edges'] = {};
    for (const [edgeKey, edgeState] of Object.entries(view.edges)) {
      if (validEdgeKeys.has(edgeKey)) {
        setSafeProp(edges, edgeKey, {
          bendPoints: edgeState.bendPoints.map((pt) => ({ x: pt.x, y: pt.y })),
        });
      }
    }

    const seenHidden = new Set<string>();
    const hiddenNodes: string[] = [];
    for (const nodeId of view.hiddenNodes) {
      if (validNodeIds.has(nodeId) && !seenHidden.has(nodeId)) {
        seenHidden.add(nodeId);
        hiddenNodes.push(nodeId);
      }
    }

    setSafeProp(prunedViews, viewId, {
      label: view.label,
      detailLevel: view.detailLevel,
      edgeMode: view.edgeMode,
      viewport: {
        x: view.viewport.x,
        y: view.viewport.y,
        zoom: view.viewport.zoom,
      },
      nodes,
      notes,
      groups,
      edges,
      hiddenNodes,
    });
  }

  return {
    version: layout.version,
    darkMode: layout.darkMode,
    showGrid: layout.showGrid,
    currentView: layout.currentView,
    views: prunedViews,
  };
}

function triggerJsonDownload(json: string, filename: string): void {
  const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore cleanup errors
    }
  }, 1000);
}

async function copyTextToClipboard(text: string): Promise<void> {
  if (
    typeof globalThis.navigator !== 'undefined' &&
    globalThis.navigator.clipboard &&
    typeof globalThis.navigator.clipboard.writeText === 'function'
  ) {
    try {
      await globalThis.navigator.clipboard.writeText(text);
      return;
    } catch {
      // Fall through to execCommand fallback on file:// or restricted origins
    }
  }

  if (typeof globalThis.document !== 'undefined') {
    const textarea = globalThis.document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    globalThis.document.body.appendChild(textarea);
    textarea.select();
    const ok =
      typeof globalThis.document.execCommand === 'function'
        ? globalThis.document.execCommand('copy')
        : false;
    textarea.remove();
    if (ok) {
      return;
    }
  }

  throw new Error('Kopírování do schránky není v tomto prohlížeči podporováno.');
}

export async function saveLayoutExport(
  layout: LayoutFile,
  filename: string,
  mode: 'download' | 'copy' | 'fsaa',
): Promise<'saved' | 'downloaded' | 'copied'> {
  const json = serializeLayoutJson(layout);

  if (mode === 'copy') {
    await copyTextToClipboard(json);
    return 'copied';
  }

  if (mode === 'fsaa') {
    const win =
      typeof globalThis.window !== 'undefined'
        ? (globalThis.window as unknown as WindowWithSavePicker)
        : undefined;
    if (
      win &&
      canUseFileSystemAccess(win) &&
      typeof win.showSaveFilePicker === 'function'
    ) {
      const handle = await win.showSaveFilePicker({
        suggestedName: filename,
        types: [
          {
            description: 'Dratogram Layout JSON',
            accept: { 'application/json': ['.json'] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(json);
      await writable.close();
      return 'saved';
    }
    triggerJsonDownload(json, filename);
    return 'downloaded';
  }

  triggerJsonDownload(json, filename);
  return 'downloaded';
}
