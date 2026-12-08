import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const action = process.argv[2];
const file = action === 'dev' ? 'plugin-dev.mjs' : 'package-plugin.mjs';
const target = process.env.MOKIDOWN_TOOLS ? pathToFileURL(resolve(process.env.MOKIDOWN_TOOLS, file)) : pathToFileURL(resolve(import.meta.dirname, "../../scripts", file));
process.argv = [process.execPath, fileURLToPath(target), '.', ...process.argv.slice(3)];
await import(target.href);
