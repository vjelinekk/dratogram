import path from 'node:path';

export interface CliIo {
    cwd?: string;
    stdout?: NodeJS.WritableStream;
    stderr?: NodeJS.WritableStream;
}

export interface ResolvedCliIo {
    cwd: string;
    stdout: NodeJS.WritableStream;
    stderr: NodeJS.WritableStream;
}

export class ReportedCliError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'ReportedCliError';
    }
}

export function writeLine(stream: NodeJS.WritableStream, line: string): void {
    stream.write(`${line}\n`);
}

export function formatErrorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
}

export function resolveStreams(io?: CliIo): ResolvedCliIo {
    return {
        cwd: io?.cwd ? path.resolve(io.cwd) : process.cwd(),
        stdout: io?.stdout ?? process.stdout,
        stderr: io?.stderr ?? process.stderr,
    };
}
