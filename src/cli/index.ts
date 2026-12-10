#!/usr/bin/env node
import { runCli } from './args.js';
import { formatErrorMessage } from './io.js';

runCli(process.argv.slice(2))
    .then((exitCode) => {
        process.exitCode = exitCode;
    })
    .catch((err: unknown) => {
        process.stderr.write(`Fatal error: ${formatErrorMessage(err)}\n`);
        process.exitCode = 1;
    });
