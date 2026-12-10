import type { ClassNode } from '../../core/model/index.js';

/** Infer an architectural layer ID from a class title or declaration kind. */
export function detectClassLayer(cls: Pick<ClassNode, 'title' | 'kind'>): string | undefined {
    const name = cls.title;
    if (/(?:Presenter|Controller|Action|Handler|Component|Control|Form|Grid)$/.test(name)) {
        return 'presenter';
    }
    if (/Facade$/.test(name)) {
        return 'facade';
    }
    if (
        /(?:Service|Manager|Checker|Builder|Calculator|Resolver|Generator|Processor|Validator|Mailer|Notifier)$/.test(
            name,
        )
    ) {
        return 'service';
    }
    if (/(?:Repository|Repo|Mapper|Dao|Store|Storage|Query)$/.test(name)) {
        return 'repository';
    }
    if (
        cls.kind === 'enum' ||
        /(?:Entity|Dto|DTO|Event|Enum|Vo|VO|Model|Status|State|Exception)$/.test(name)
    ) {
        return 'model';
    }
    return undefined;
}
