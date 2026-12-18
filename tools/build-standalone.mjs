// Node entry for the single-file build: reads the project and writes
// dist/aetherfall.html. Run with `node tools/build-standalone.mjs`.
// tools/bundle-core.js does the work, so the same build runs in the browser.

import { readFile, readdir, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildStandalone, bundleModules } from './bundle-core.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function listModules(rel) {
  const out = [];
  const entries = await readdir(path.join(root, rel), { withFileTypes: true });
  for (const entry of entries) {
    const child = `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...(await listModules(child)));
    else if (entry.name.endsWith('.js')) out.push(child);
  }
  return out;
}

const ids = [
  ...(await listModules('src')),
  'vendor/symbols.js',
  'vendor/three/three.module.min.js',
  'vendor/three/three.core.min.js'
];

const files = {};
for (const id of ids) files[id] = await readFile(path.join(root, id), 'utf8');

const css = await readFile(path.join(root, 'styles/main.css'), 'utf8');
const colyseus = await readFile(path.join(root, 'vendor/colyseus/colyseus.js'), 'utf8');
const icon = {
  mime: 'image/png',
  base64: (await readFile(path.join(root, 'assets/icon.png'))).toString('base64')
};

// A syntax error here fails the build instead of shipping a blank page.
try {
  new Function(bundleModules(files));
} catch (error) {
  console.error(`The bundled script does not parse: ${error.message}`);
  process.exit(1);
}

const html = buildStandalone({ files, css, colyseus, icon });

await mkdir(path.join(root, 'dist'), { recursive: true });
await writeFile(path.join(root, 'dist/aetherfall.html'), html);

console.log(`Bundled ${ids.length} modules into dist/aetherfall.html (${(html.length / 1024).toFixed(0)} KB).`);
