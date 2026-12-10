import type { ClassNode } from '../../core/model/index.js';

function detectLayerFromSuffix(title: string, kind?: string): string | undefined {
    if (/(?:Presenter|Controller|Action|Handler|Component|Control|Form|Grid)$/.test(title)) {
        return 'presenter';
    }
    if (/Facade$/.test(title)) {
        return 'facade';
    }
    if (
        /(?:Service|Manager|Checker|Builder|Calculator|Resolver|Generator|Processor|Validator|Mailer|Notifier)$/.test(
            title,
        )
    ) {
        return 'service';
    }
    if (/(?:Repository|Repo|Mapper|Dao|Store|Storage|Query)$/.test(title)) {
        return 'repository';
    }
    if (
        kind === 'enum' ||
        /(?:Entity|Dto|DTO|Event|Enum|Vo|VO|Model|Status|State|Exception)$/.test(title)
    ) {
        return 'model';
    }
    return undefined;
}

function detectLayerFromPath(namespace?: string, file?: string): string | undefined {
    const raw = (namespace || file || '').toLowerCase();
    if (!raw) return undefined;
    const segs = raw.split(/[/\\.]+/).filter(Boolean);

    if (segs.includes('cli')) return 'cli';
    if (segs.includes('hooks')) return 'hooks';
    if (segs.includes('components') || segs.includes('pages') || segs.includes('views')) {
        return 'ui';
    }
    if (
        segs.includes('state') ||
        segs.includes('store') ||
        segs.includes('stores') ||
        segs.includes('geometry')
    ) {
        return 'state';
    }
    if (segs.includes('node') || segs.includes('analyzers') || segs.includes('adapters')) {
        return 'node';
    }
    if (segs.includes('model') || segs.includes('models')) return 'model';
    if (segs.includes('core') || segs.includes('domain')) return 'core';
    return undefined;
}

/** Infer an architectural layer ID from a class title, declaration kind, or module path. */
export function detectClassLayer(
    cls: Pick<ClassNode, 'title' | 'kind'> & { file?: string; namespace?: string },
): string | undefined {
    if (cls.kind === 'component') return 'ui';
    if (cls.kind === 'hook') return 'hooks';
    if (cls.kind === 'types') return 'model';

    if (cls.kind === 'module') {
        return (
            detectLayerFromPath(cls.namespace, cls.file) ??
            detectLayerFromSuffix(cls.title, cls.kind)
        );
    }

    return (
        detectLayerFromSuffix(cls.title, cls.kind) ?? detectLayerFromPath(cls.namespace, cls.file)
    );
}
