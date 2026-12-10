import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
    {
        ignores: [
            'dist/**',
            'node_modules/**',
            '.superpowers/**',
            'tests/fixtures/**',
            'examples/**',
        ],
    },
    js.configs.recommended,
    ...tseslint.configs.recommended,
    {
        files: ['src/**/*.ts', 'viewer/src/**/*.{ts,tsx}', 'tests/**/*.ts'],
        rules: {
            '@typescript-eslint/no-unused-vars': [
                'error',
                { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
            ],
            '@typescript-eslint/consistent-type-imports': [
                'error',
                { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
            ],
            'no-console': ['warn', { allow: ['warn', 'error'] }],
        },
    },
    {
        files: ['src/**/*.ts', 'viewer/src/**/*.{ts,tsx}'],
        rules: {
            'max-lines-per-function': [
                'warn',
                { max: 100, skipBlankLines: true, skipComments: true, IIFEs: true },
            ],
        },
    },
    {
        files: ['src/core/**/*.ts'],
        rules: {
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            group: ['node:*'],
                            message: 'src/core/ musí zůstat browser-safe bez node:* importů.',
                        },
                        {
                            group: ['**/node/**', '../node/**', '../../node/**'],
                            message: 'src/core/ nesmí importovat ze src/node/.',
                        },
                    ],
                },
            ],
        },
    },
    {
        files: ['viewer/src/**/*.{ts,tsx}'],
        plugins: {
            'react-hooks': reactHooks,
        },
        rules: {
            ...reactHooks.configs.recommended.rules,
            'no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            group: ['node:*'],
                            message: 'viewer/ musí zůstat browser-safe bez node:* importů.',
                        },
                        {
                            group: ['**/src/node/**'],
                            message: 'viewer/ smí importovat jen z src/core/, nikdy ze src/node/.',
                        },
                    ],
                },
            ],
        },
    },
    eslintConfigPrettier,
);
