// Runs every *.test.mjs in this folder and its subfolders, one process each, and reports a summary
// Up to 4 suites run at once (TEST_JOBS=<n> changes that, TEST_JOBS=1 runs them one by one): some
// suites are timing-sensitive and fail when more run together. Each suite's output is printed in
// file order once it has finished.
import { readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('.', import.meta.url));
const JOBS = Math.max(1, Number(process.env.TEST_JOBS) || 4);

function collect(base, prefix = '') {
  const found = [];
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...collect(join(base, entry.name), rel));
    else if (entry.name.endsWith('.test.mjs')) found.push(rel);
  }
  return found;
}

const files = collect(dir).sort();

function runSuite(file) {
  return new Promise((resolve) => {
    const chunks = [];
    const child = spawn(process.execPath, [join(dir, file)], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', (c) => chunks.push(c));
    child.stderr.on('data', (c) => chunks.push(c));
    child.on('close', (code) => resolve({ output: Buffer.concat(chunks).toString(), ok: code === 0 }));
  });
}

const results = new Array(files.length);
let printed = 0;
let failed = 0;
// Prints every finished suite that has no unfinished suite before it
const flush = () => {
  while (printed < files.length && results[printed]) {
    const { output, ok } = results[printed];
    console.log(`\n=== ${files[printed]} ===`);
    process.stdout.write(output);
    if (!ok) failed++;
    printed++;
  }
};

let next = 0;
const worker = async () => {
  while (next < files.length) {
    const i = next++;
    results[i] = await runSuite(files[i]);
    flush();
  }
};
await Promise.all(Array.from({ length: Math.min(JOBS, files.length) }, worker));

console.log(`\n${files.length - failed} of ${files.length} suites passed`);
process.exit(failed ? 1 : 0);
