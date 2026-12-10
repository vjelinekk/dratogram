import type { Layer } from '../../core/model/index.js';

export const PHP_EXTENSIONS = ['.php'];
export const TS_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts'];

export const DEFAULT_PARAM_MAX_LENGTH = 80;

export const STANDARD_LAYERS: readonly Layer[] = [
    { id: 'cli', title: 'CLI', color: '#06B6D4' },
    { id: 'presenter', title: 'Presentery', color: '#3B82F6' },
    { id: 'ui', title: 'UI Komponenty', color: '#3B82F6' },
    { id: 'facade', title: 'Fasády', color: '#D97706' },
    { id: 'hooks', title: 'Hooky', color: '#EC4899' },
    { id: 'service', title: 'Služby', color: '#10B981' },
    { id: 'node', title: 'Node adaptéry', color: '#D97706' },
    { id: 'state', title: 'Stav a geometrie', color: '#10B981' },
    { id: 'repository', title: 'Repozitáře', color: '#8B5CF6' },
    { id: 'core', title: 'Jádro', color: '#8B5CF6' },
    { id: 'model', title: 'Modely a typy', color: '#64748B' },
];

export const GENERIC_ROOT_SEGMENTS = new Set(['src', 'app', 'lib', 'source', 'packages']);

export const DEFAULT_LEGEND_CONTENT = [
    '**Stavy (barvy hlaviček)**',
    '- břidlicová (`unchanged`): beze změny',
    '- oranžová (`changed`): upraveno',
    '- zelená (`new`): nově přidáno',
    '- fialová (`proposed`): návrh',
    '- červená (`removed`): odstraněno',
    '- šedá (`reference`): reference',
].join('\n');
