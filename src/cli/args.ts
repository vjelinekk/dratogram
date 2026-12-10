import { parseArgs } from 'node:util';
import type { AnalyzerLang } from '../node/analyzers/index.js';
import { runBuild } from './build.js';
import { runGenerate } from './generate.js';
import { formatErrorMessage, resolveStreams, writeLine } from './io.js';
import type { CliIo, ResolvedCliIo } from './types.js';
import { runValidate } from './validate.js';

const HELP_TEXT = `Usage:
  dratogram build <file.dg> [-o <out.html>] [--layout <path>] [--watch]
  dratogram generate [paths...] -o <out.dg> [--lang php,ts] [--diff <git-ref>] [--context-depth 1] [--no-layers] [--build]
  dratogram validate <file.dg>
`;

export function parseLangList(raw: string): AnalyzerLang[] {
    const parts = raw
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
    if (parts.length === 0) {
        throw new Error('Option "--lang" requires at least one language (php, ts).');
    }
    const langs: AnalyzerLang[] = [];
    for (const part of parts) {
        if (part === 'php') {
            if (!langs.includes('php')) langs.push('php');
        } else if (part === 'ts' || part === 'typescript') {
            if (!langs.includes('ts')) langs.push('ts');
        } else {
            throw new Error(`Unsupported language "${part}" in "--lang" (expected php, ts).`);
        }
    }
    return langs;
}

export async function handleValidateCli(rest: string[], io: ResolvedCliIo): Promise<number> {
    const { cwd, stdout, stderr } = io;
    let parsed;
    try {
        parsed = parseArgs({
            args: rest,
            options: {
                help: { type: 'boolean', short: 'h', default: false },
            },
            allowPositionals: true,
            strict: true,
        });
    } catch (err) {
        writeLine(stderr, formatErrorMessage(err));
        return 1;
    }

    if (parsed.values.help) {
        writeLine(stdout, 'Usage: dratogram validate <file.dg>');
        return 0;
    }
    if (parsed.positionals.length !== 1) {
        writeLine(stderr, 'Usage: dratogram validate <file.dg>');
        return 1;
    }

    return runValidate({
        filePath: parsed.positionals[0],
        cwd,
        stdout,
        stderr,
    });
}

export async function handleBuildCli(rest: string[], io: ResolvedCliIo): Promise<number> {
    const { cwd, stdout, stderr } = io;
    const usage = 'Usage: dratogram build <file.dg> [-o <out.html>] [--layout <path>] [--watch]';
    let parsed;
    try {
        parsed = parseArgs({
            args: rest,
            options: {
                output: { type: 'string', short: 'o' },
                out: { type: 'string' },
                layout: { type: 'string' },
                watch: { type: 'boolean', short: 'w', default: false },
                help: { type: 'boolean', short: 'h', default: false },
            },
            allowPositionals: true,
            strict: true,
        });
    } catch (err) {
        writeLine(stderr, formatErrorMessage(err));
        return 1;
    }

    if (parsed.values.help) {
        writeLine(stdout, usage);
        return 0;
    }
    if (parsed.positionals.length !== 1) {
        writeLine(stderr, usage);
        return 1;
    }

    const result = await runBuild({
        filePath: parsed.positionals[0],
        outPath: parsed.values.output ?? parsed.values.out,
        layoutPath: parsed.values.layout,
        watch: parsed.values.watch,
        cwd,
        stdout,
        stderr,
    });

    if (result.exitCode === 0 && parsed.values.watch && result.close) {
        await new Promise<void>((resolve) => {
            const stop = (): void => {
                process.off('SIGINT', stop);
                process.off('SIGTERM', stop);
                result.close?.();
                resolve();
            };
            process.on('SIGINT', stop);
            process.on('SIGTERM', stop);
        });
    }

    return result.exitCode;
}

export async function handleGenerateCli(rest: string[], io: ResolvedCliIo): Promise<number> {
    const { cwd, stdout, stderr } = io;
    let parsed;
    try {
        parsed = parseArgs({
            args: rest,
            options: {
                output: { type: 'string', short: 'o' },
                out: { type: 'string' },
                lang: { type: 'string' },
                diff: { type: 'string' },
                'context-depth': { type: 'string' },
                title: { type: 'string' },
                'no-layers': { type: 'boolean', default: false },
                build: { type: 'boolean', default: false },
                help: { type: 'boolean', short: 'h', default: false },
            },
            allowPositionals: true,
            strict: true,
        });
    } catch (err) {
        writeLine(stderr, formatErrorMessage(err));
        return 1;
    }

    if (parsed.values.help) {
        writeLine(
            stdout,
            'Usage: dratogram generate [paths...] -o <out.dg> [--lang php,ts] [--diff <git-ref>] [--context-depth 1] [--no-layers] [--build]',
        );
        return 0;
    }

    const outPath = parsed.values.output ?? parsed.values.out;
    if (!outPath) {
        writeLine(stderr, 'Missing required "-o <out.dg>" option for generate.');
        return 1;
    }

    let langs: AnalyzerLang[] = ['php', 'ts'];
    if (parsed.values.lang !== undefined) {
        try {
            langs = parseLangList(parsed.values.lang);
        } catch (err) {
            writeLine(stderr, formatErrorMessage(err));
            return 1;
        }
    }

    let contextDepth = 1;
    if (parsed.values['context-depth'] !== undefined) {
        const rawDepth = parsed.values['context-depth'];
        if (!/^\d+$/.test(rawDepth)) {
            writeLine(
                stderr,
                `Invalid "--context-depth" value "${rawDepth}": expected non-negative integer.`,
            );
            return 1;
        }
        contextDepth = Number.parseInt(rawDepth, 10);
    }

    return runGenerate({
        paths: parsed.positionals,
        outPath,
        langs,
        diffRef: parsed.values.diff,
        contextDepth,
        detectLayers: !parsed.values['no-layers'],
        build: parsed.values.build,
        title: parsed.values.title,
        cwd,
        stdout,
        stderr,
    });
}

/**
 * Parse CLI arguments (`build`, `generate`, `validate`) and run the selected command.
 */
export async function runCli(argv: string[], io?: CliIo): Promise<number> {
    const resolved = resolveStreams(io);

    if (argv.length === 0 || argv[0] === '--help' || argv[0] === '-h' || argv[0] === 'help') {
        writeLine(resolved.stdout, HELP_TEXT.trimEnd());
        return 0;
    }

    const command = argv[0];
    const rest = argv.slice(1);

    if (command === 'validate') {
        return handleValidateCli(rest, resolved);
    }
    if (command === 'build') {
        return handleBuildCli(rest, resolved);
    }
    if (command === 'generate') {
        return handleGenerateCli(rest, resolved);
    }

    writeLine(resolved.stderr, `Unknown command "${command}".\n\n${HELP_TEXT.trimEnd()}`);
    return 1;
}
