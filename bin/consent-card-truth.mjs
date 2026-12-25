#!/usr/bin/env node
import { runCli } from "../src/cli.js";

const { exitCode, stdout } = runCli(process.argv.slice(2));
process.stdout.write(stdout + "\n");
process.exitCode = exitCode;
