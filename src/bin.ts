#!/usr/bin/env node
// Entry point for the `aat` command. Kept separate from cli.ts so it always runs,
// even when npm starts it through a link or a Windows .cmd shim.
import { main } from "./cli.js";

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (err: Error) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  },
);
