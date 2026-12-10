import { resolveHeaderColor } from '../../../src/core/model/status.js';
import type { Diagram } from '../../../src/core/model/types.js';

export interface SearchEntry {
    id: string;
    kind: 'class' | 'page' | 'note';
    kindLabel: string;
    title: string;
    subtitle: string;
    color: string;
    hidden: boolean;
    searchFolded: string;
}

function foldForSearch(input: string): string {
    return input
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

/** Build searchable index entries for all classes, pages, and notes in a diagram. */
export function buildSearchEntries(
    diagram: Diagram,
    hiddenNodes: Iterable<string>,
    darkMode: boolean,
): SearchEntry[] {
    const hiddenSet = hiddenNodes instanceof Set ? hiddenNodes : new Set(hiddenNodes);
    const out: SearchEntry[] = [];

    for (const cls of diagram.classes) {
        const subtitle = cls.file ?? cls.namespace ?? cls.id;
        const methodsText = cls.methods.map((m) => m.name).join(' ');
        out.push({
            id: cls.id,
            kind: 'class',
            kindLabel: cls.kind ?? 'class',
            title: cls.title,
            subtitle,
            color: resolveHeaderColor(cls.status, cls.color, darkMode),
            hidden: hiddenSet.has(cls.id),
            searchFolded: foldForSearch(
                `${cls.title} ${cls.id} ${subtitle} ${cls.kind ?? ''} ${methodsText}`,
            ),
        });
    }

    for (const page of diagram.pages) {
        const subtitle = page.route ?? page.id;
        out.push({
            id: page.id,
            kind: 'page',
            kindLabel: page.viewport,
            title: page.title,
            subtitle,
            color: resolveHeaderColor(page.status, page.color, darkMode),
            hidden: hiddenSet.has(page.id),
            searchFolded: foldForSearch(`${page.title} ${page.id} ${subtitle}`),
        });
    }

    for (const note of diagram.notes) {
        const title = note.title ?? note.id;
        out.push({
            id: note.id,
            kind: 'note',
            kindLabel: 'poznámka',
            title,
            subtitle: note.content.slice(0, 64).replace(/\s+/g, ' '),
            color: '#D97706',
            hidden: false,
            searchFolded: foldForSearch(`${title} ${note.id} ${note.content}`),
        });
    }

    return out;
}

/** Filter search entries by diacritic-insensitive whitespace-tokenized query. */
export function filterSearchEntries(entries: readonly SearchEntry[], query: string): SearchEntry[] {
    const q = foldForSearch(query.trim());
    if (!q) {
        return [...entries];
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    return entries.filter((entry) => tokens.every((token) => entry.searchFolded.includes(token)));
}
