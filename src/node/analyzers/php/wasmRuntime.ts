import { createRequire } from 'node:module';
import Parser from 'web-tree-sitter';

let phpLanguagePromise: Promise<Parser.Language> | null = null;

/** Lazily initialize `web-tree-sitter` and load `tree-sitter-php.wasm` once. */
export async function getPhpLanguage(): Promise<Parser.Language> {
    if (!phpLanguagePromise) {
        phpLanguagePromise = (async () => {
            await Parser.init();
            const require = createRequire(import.meta.url);
            const wasmPath = require.resolve('tree-sitter-wasms/out/tree-sitter-php.wasm');
            return Parser.Language.load(wasmPath);
        })().catch((err) => {
            phpLanguagePromise = null;
            throw err;
        });
    }
    return phpLanguagePromise;
}
