import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const viewerRoot = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
    root: viewerRoot,
    resolve: {
        alias: {
            '@core': path.resolve(viewerRoot, '../src/core'),
        },
    },
    plugins: [
        react(),
        viteSingleFile({
            removeViteModuleLoader: false,
        }),
    ],
    build: {
        outDir: '../dist/viewer',
        emptyOutDir: true,
        sourcemap: false,
    },
});
