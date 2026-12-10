import fsp from 'node:fs/promises';
import path from 'node:path';
import { DslSyntaxError, parseDiagram } from '../core/dsl/index.js';
import type { Diagram } from '../core/model/types.js';
import { type ValidationIssue, validateDiagram } from '../node/fsAssets.js';
import {
    type CliIo,
    ReportedCliError,
    formatErrorMessage,
    resolveStreams,
    writeLine,
} from './io.js';

export interface ValidateCommandOptions extends CliIo {
    filePath: string;
}

export async function readAndValidateDiagram(
    dgPath: string,
    stderr: NodeJS.WritableStream,
): Promise<{ diagram: Diagram; issues: ValidationIssue[] }> {
    let source: string;
    try {
        source = await fsp.readFile(dgPath, 'utf8');
    } catch (err) {
        writeLine(stderr, `Error reading "${dgPath}": ${formatErrorMessage(err)}`);
        throw new ReportedCliError('read failed');
    }

    let diagram: Diagram;
    try {
        diagram = parseDiagram(source);
    } catch (err) {
        if (err instanceof DslSyntaxError) {
            writeLine(stderr, `${dgPath}:${err.line}:${err.col}: ${err.message}`);
        } else {
            writeLine(stderr, `Parse error in "${dgPath}": ${formatErrorMessage(err)}`);
        }
        throw new ReportedCliError('parse failed');
    }

    const issues = validateDiagram(diagram, { baseDir: path.dirname(dgPath) });
    let errorCount = 0;
    for (const issue of issues) {
        if (issue.severity === 'warning') {
            writeLine(stderr, `[warning] ${issue.code}: ${issue.message}`);
        } else {
            errorCount += 1;
            writeLine(stderr, `[error] ${issue.code}: ${issue.message}`);
        }
    }

    if (errorCount > 0) {
        throw new ReportedCliError(`Validation failed with ${errorCount} error(s)`);
    }

    return { diagram, issues };
}

/**
 * Parse and validate a `.dg` diagram file, reporting syntax errors with `line:col`,
 * asset/reference errors (exit 1), and external URL warnings (exit 0).
 */
export async function runValidate(options: ValidateCommandOptions): Promise<number> {
    const { cwd, stdout, stderr } = resolveStreams(options);
    const dgPath = path.resolve(cwd, options.filePath);

    try {
        const { issues } = await readAndValidateDiagram(dgPath, stderr);
        const warnings = issues.filter((i) => i.severity === 'warning').length;
        const suffix = warnings > 0 ? ` (${warnings} warning${warnings === 1 ? '' : 's'})` : '';
        writeLine(stdout, `Valid: ${dgPath}${suffix}`);
        return 0;
    } catch (err) {
        if (!(err instanceof ReportedCliError)) {
            writeLine(stderr, `Validation error: ${formatErrorMessage(err)}`);
        }
        return 1;
    }
}
