// Builds the whole game into one self-contained HTML file.
//
// The game is plain ES modules served as they are: index.html maps "three" to
// the vendored build and loads src/main.js through an import map. A single
// file has to carry its own module graph, so every module is wrapped in a
// factory, its import statements become a tiny require() and its exports
// become getters on an exports object. Nothing is fetched at run time: the
// file works from GitHub Pages, from any web host, or from a file on disk.
//
// No dependencies: the same code runs in Node (tools/build-standalone.mjs, in
// GitHub Actions) and in the browser (to test the build without a shell).

const IMPORT_MAP = { three: 'vendor/three/three.module.min.js' };

/// Joins a directory and a path, collapsing "." and "..".
export function normalizePath(path) {
  const parts = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

export function dirname(id) {
  const cut = id.lastIndexOf('/');
  return cut < 0 ? '' : id.slice(0, cut);
}

/// The module id a specifier points at, from inside module `fromId`.
export function resolveSpecifier(specifier, fromId) {
  if (Object.prototype.hasOwnProperty.call(IMPORT_MAP, specifier)) return IMPORT_MAP[specifier];
  if (specifier.startsWith('./') || specifier.startsWith('../')) {
    return normalizePath(dirname(fromId) + '/' + specifier);
  }
  throw new Error(`No import map entry for "${specifier}" (imported by ${fromId})`);
}

/// The statement that pulls `clause` (the text between `import` and `from`)
/// out of module `id`.
function requireClause(clause, id) {
  const target = JSON.stringify(id);
  let rest = clause.trim();

  if (rest.startsWith('*')) {
    const ns = /^\*\s+as\s+([A-Za-z_$][\w$]*)$/.exec(rest);
    if (!ns) throw new Error(`Bad namespace import "${clause}" in ${id}`);
    return `const ${ns[1]} = __require(${target});`;
  }

  if (rest.startsWith('{')) {
    const inner = rest.slice(1, rest.lastIndexOf('}'));
    const names = inner.split(',').map((s) => s.trim()).filter(Boolean).map((item) => {
      const alias = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(item);
      return alias ? `${alias[1]}: ${alias[2]}` : item;
    });
    return `const { ${names.join(', ')} } = __require(${target});`;
  }

  const def = /^([A-Za-z_$][\w$]*)\s*(?:,\s*([\s\S]*))?$/.exec(rest);
  if (!def) throw new Error(`Bad import clause "${clause}" in ${id}`);
  const parts = [`const ${def[1]} = __require(${target}).default;`];
  if (def[2]) parts.push(requireClause(def[2], id));
  return parts.join(' ');
}

/// Rewrites one ES module into a factory body: imports become require()
/// calls, exports become getter registrations, and the export keyword goes.
export function transformModule(id, source) {
  let code = source;
  const exported = []; // [exportedName, localName]

  // import { a, b as c } from './x.js' — on one line or across several.
  code = code.replace(
    /^[ \t]*import\s+([\s\S]*?)\s+from\s*(["'])([^"']+)\2[ \t]*;?[ \t]*$/gm,
    (match, clause, quote, specifier) => requireClause(clause, resolveSpecifier(specifier, id))
  );

  // The minified build's `import{...}from"./three.core.min.js";` sits on the
  // same line as code, so it is matched wherever it is.
  code = code.replace(
    /\bimport\s*\{([^{}]*)\}\s*from\s*(["'])([^"']+)\2\s*;?/g,
    (match, names, quote, specifier) => requireClause('{' + names + '}', resolveSpecifier(specifier, id))
  );

  // import './x.js'; — side-effect only.
  code = code.replace(
    /^[ \t]*import\s*(["'])([^"']+)\1[ \t]*;?[ \t]*$/gm,
    (match, quote, specifier) => `__require(${JSON.stringify(resolveSpecifier(specifier, id))});`
  );

  // export { a, b as c } from './x.js' — the minified build re-publishes
  // three.core's names this way. Each becomes a getter reading the other
  // module's export, so the names are live without binding them locally.
  let reexports = 0;
  code = code.replace(
    /export\s*\{([^{}]*)\}\s*from\s*(["'])([^"']+)\2\s*;?/g,
    (match, items, quote, specifier) => {
      const holder = `__re${reexports++}`;
      const lines = [`const ${holder} = __require(${JSON.stringify(resolveSpecifier(specifier, id))});`];
      for (const item of items.split(',').map((s) => s.trim()).filter(Boolean)) {
        const alias = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(item);
        const source = alias ? alias[1] : item;
        const name = alias ? alias[2] : item;
        lines.push(
          `Object.defineProperty(exports, ${JSON.stringify(name)}, { enumerable: true, get: function () { return ${holder}.${source}; } });`
        );
      }
      return lines.join('\n');
    }
  );

  // export const/let/var/function/class name
  code = code.replace(
    /^([ \t]*)export\s+(const|let|var|function|class|async function)\s+([A-Za-z_$][\w$]*)/gm,
    (match, indent, keyword, name) => {
      exported.push([name, name]);
      return `${indent}${keyword} ${name}`;
    }
  );

  // export { a, b as c }; — including the minified `export{a as B,...};` tail.
  code = code.replace(/export\s*\{([^{}]*)\}\s*;?/g, (match, items) => {
    for (const item of items.split(',').map((s) => s.trim()).filter(Boolean)) {
      const alias = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(item);
      if (alias) exported.push([alias[2], alias[1]]);
      else exported.push([item, item]);
    }
    return '';
  });

  return { code, exported };
}

/// Every module, wrapped, plus the tiny loader that runs the entry module.
export function bundleModules(files, entry = 'src/main.js') {
  if (!files[entry]) throw new Error(`Entry module ${entry} is missing`);

  const chunks = [
    '(function () {',
    '  "use strict";',
    '  var __defs = Object.create(null);',
    '  var __cache = Object.create(null);',
    '  function __def(id, factory) { __defs[id] = factory; }',
    '  function __require(id) {',
    '    var cached = __cache[id];',
    '    if (cached) return cached.exports;',
    '    var factory = __defs[id];',
    '    if (!factory) throw new Error("Module not found: " + id);',
    '    var module = { exports: {} };',
    '    __cache[id] = module;',
    '    factory(module.exports, __require);',
    '    return module.exports;',
    '  }'
  ];

  for (const id of Object.keys(files)) {
    const { code, exported } = transformModule(id, files[id]);
    chunks.push(`  /* ${id} */`);
    chunks.push(`  __def(${JSON.stringify(id)}, function (exports, __require) {`);
    chunks.push('    "use strict";');
    for (const [name, local] of exported) {
      chunks.push(
        `    Object.defineProperty(exports, ${JSON.stringify(name)}, { enumerable: true, get: function () { return ${local}; } });`
      );
    }
    chunks.push(code);
    chunks.push('  });');
  }

  chunks.push(`  __require(${JSON.stringify(entry)});`);
  chunks.push('})();');
  return chunks.join('\n');
}

/// The single-file page: the game's styles, the vendored Colyseus SDK, the
/// bundled module graph, and the favicon, with no external references at all.
export function buildStandalone({ files, css = '', colyseus = '', icon = null, entry = 'src/main.js', title = 'Aetherfall' }) {
  const script = bundleModules(files, entry);

  // A literal "</script" or "</style" inside the code would end the inline
  // element early; "<\/script" means the same thing in JavaScript.
  const strip = (text) => text.replace(/^\/\/# sourceMappingURL=.*$/gm, '');
  const safeScript = strip(script).replace(/<\/script/gi, '<\\/script');
  const safeColyseus = strip(colyseus).replace(/<\/script/gi, '<\\/script');
  const safeCss = css.replace(/<\/style/gi, '<\\/style');
  const favicon = icon ? `\n<link rel="icon" href="data:${icon.mime};base64,${icon.base64}">` : '';

  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">',
    `<title>${title}</title>${favicon}`,
    '<style>',
    safeCss,
    '</style>',
    '</head>',
    '<body>',
    '<div id="stage"></div>',
    '<div id="hud"></div>',
    '<!-- Aetherfall — one self-contained file: the game, its styles and the vendored',
    '     libraries are all inline, so it runs from any web host with no other files. -->',
    '<script>',
    safeColyseus,
    '</script>',
    '<script>',
    safeScript,
    '</script>',
    '</body>',
    '</html>',
    ''
  ].join('\n');
}
