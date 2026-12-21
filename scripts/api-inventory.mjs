// Read-only inventory of this project's literal Express routes and exported OpenAPI paths.
// Run from the repository root. An optional Git revision reads a snapshot without checkout.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const ref = process.argv[2];
const sha = ref && git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}');
const read = path => sha ? git('show', sha + ':' + path) : readFileSync(path, 'utf8');
const files = (sha ? git('ls-tree', '-r', '--name-only', sha) : git('ls-files')).split('\n');
const prefix = read('src/config/env.ts').match(/API_PREFIX:\s*process\.env\.API_PREFIX\s*\?\?\s*['"]([^'"]+)/)?.[1];
assert(prefix, 'Review the default prefix in src/config/env.ts');
const app = read('src/app.ts');
const mounts = new Map();
for (const [, path, router] of app.matchAll(/^app\.use\(`\$\{env\.API_PREFIX\}([^`]+)`,\s*(\w+)\);/gm)) {
  assert(!mounts.has(router), 'Multiple mounts for ' + router);
  mounts.set(router, path);
}

const routes = new Set();
const seen = new Set();
for (const file of files.filter(f => /^src\/modules\/.*\.routes\.ts$/.test(f))) {
  const src = read(file);
  const calls = [...src.matchAll(/^\s*(\w+Routes)\.(get|post|put|delete|patch|head|options)\(\s*['"]([^'"]+)['"]/gm)];
  assert(calls.length && calls.length === (src.match(/^\s*\w+Routes\.\w+\(/gm) || []).length,
    'Review route syntax in ' + file);
  for (const [, router, method, path] of calls) {
    assert(mounts.has(router), 'Unknown mount for ' + router);
    seen.add(router);
    const full = prefix + mounts.get(router) + path.replace(/\/$/, '').replace(/:(\w+)/g, '{$1}');
    const key = method.toUpperCase() + ' ' + full;
    assert(!routes.has(key), 'Duplicate ' + key);
    routes.add(key);
  }
}
assert.equal(seen.size, mounts.size, 'Uncounted router');

const spec = JSON.parse(read('swagger.json'));
const documented = new Set();
for (const [path, item] of Object.entries(spec.paths)) {
  for (const method of Object.keys(item).filter(m => /^(get|post|put|delete|patch|head|options|trace)$/.test(m))) {
    documented.add(method.toUpperCase() + ' ' + path);
  }
}
// Compare literal paths separately from the operation names after removing the API prefix.
const relative = key => key.replace(/^(.*?) \/api(?:\/v\d+)?\//, '$1 /');
const names = new Set([...routes].map(relative));
const docs = new Set([...documented].map(relative));
assert.equal(names.size, routes.size, 'Review overlapping route versions');
assert.equal(docs.size, documented.size, 'Review overlapping Swagger versions');
const missing = [...names].filter(key => !docs.has(key)).sort();
const extra = [...docs].filter(key => !names.has(key)).sort();
console.log(JSON.stringify({
  revision: sha || 'working tree', prefix, modules: seen.size, operations: routes.size,
  swaggerOperations: documented.size, exactMatches: [...routes].filter(key => documented.has(key)).length,
  matchesIgnoringPrefix: names.size - missing.length, missing, extra
}, null, 2));
