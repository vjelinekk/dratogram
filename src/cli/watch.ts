import fs from 'node:fs';
import path from 'node:path';
import { ReportedCliError, formatErrorMessage, writeLine } from './io.js';

export interface BuildWatcherOptions {
    dgPath: string;
    layoutPath: string;
    initialAssets: string[];
    stdout: NodeJS.WritableStream;
    stderr: NodeJS.WritableStream;
    rebuild: () => Promise<string[]>;
}

export interface BuildWatcherHandle {
    close: () => void;
}

function groupTargetsByDir(files: string[]): Map<string, Set<string>> {
    const targetsByDir = new Map<string, Set<string>>();
    for (const filePath of files) {
        const resolved = path.resolve(filePath);
        const dir = path.dirname(resolved);
        const name = path.basename(resolved);
        let set = targetsByDir.get(dir);
        if (!set) {
            set = new Set<string>();
            targetsByDir.set(dir, set);
        }
        set.add(name);
    }
    return targetsByDir;
}

function syncDirectoryWatchers(params: {
    nextTargetsByDir: Map<string, Set<string>>;
    watchers: Map<string, fs.FSWatcher>;
    isClosed: () => boolean;
    getTargetsForDir: (dir: string) => Set<string> | undefined;
    onTargetChanged: () => void;
    stderr: NodeJS.WritableStream;
}): void {
    const { nextTargetsByDir, watchers, isClosed, getTargetsForDir, onTargetChanged, stderr } =
        params;

    for (const [dir, watcher] of watchers) {
        if (!nextTargetsByDir.has(dir)) {
            watcher.close();
            watchers.delete(dir);
        }
    }

    for (const dir of nextTargetsByDir.keys()) {
        if (watchers.has(dir) || !fs.existsSync(dir)) {
            continue;
        }
        const watcher = fs.watch(dir, (_eventType, filename) => {
            if (isClosed()) return;
            const targets = getTargetsForDir(dir);
            if (!targets) return;
            if (filename !== null && filename !== undefined && !targets.has(String(filename))) {
                return;
            }
            onTargetChanged();
        });
        watcher.on('error', (err) => {
            if (!isClosed()) {
                writeLine(stderr, `Watch warning (${dir}): ${err.message}`);
            }
        });
        watchers.set(dir, watcher);
    }
}

export function createBuildWatcher(options: BuildWatcherOptions): BuildWatcherHandle {
    const { dgPath, layoutPath, stdout, stderr, rebuild } = options;
    let closed = false;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    let building = false;
    let pendingRebuild = false;
    const watchers = new Map<string, fs.FSWatcher>();
    let watchedTargetsByDir = new Map<string, Set<string>>();

    const syncWatchers = (assetFiles: string[]): void => {
        watchedTargetsByDir = groupTargetsByDir([dgPath, layoutPath, ...assetFiles]);
        syncDirectoryWatchers({
            nextTargetsByDir: watchedTargetsByDir,
            watchers,
            isClosed: () => closed,
            getTargetsForDir: (dir) => watchedTargetsByDir.get(dir),
            onTargetChanged: scheduleRebuild,
            stderr,
        });
    };

    const triggerRebuild = async (): Promise<void> => {
        if (closed) return;
        if (building) {
            pendingRebuild = true;
            return;
        }
        building = true;
        try {
            const nextAssets = await rebuild();
            if (!closed) {
                syncWatchers(nextAssets);
            }
        } catch (err) {
            if (!(err instanceof ReportedCliError)) {
                writeLine(stderr, `Rebuild error: ${formatErrorMessage(err)}`);
            }
        } finally {
            building = false;
            if (pendingRebuild && !closed) {
                pendingRebuild = false;
                void triggerRebuild();
            }
        }
    };

    const scheduleRebuild = (): void => {
        if (closed) return;
        if (debounceTimer !== null) {
            clearTimeout(debounceTimer);
        }
        debounceTimer = setTimeout(() => {
            debounceTimer = null;
            void triggerRebuild();
        }, 100);
    };

    syncWatchers(options.initialAssets);
    writeLine(stdout, `Watching ${dgPath} and related assets...`);

    const close = (): void => {
        if (closed) return;
        closed = true;
        if (debounceTimer !== null) {
            clearTimeout(debounceTimer);
            debounceTimer = null;
        }
        for (const watcher of watchers.values()) {
            watcher.close();
        }
        watchers.clear();
    };

    return { close };
}
