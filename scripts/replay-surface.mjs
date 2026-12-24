// Prints, as JSON, the part of an OpenAPI spec a queued action's replay
// depends on: the spec's version, and for replaySyncActions and every
// operation marked x-replayable its method, path, x- extensions, parameters
// and request body, each $ref resolved transitively, documentation dropped
// and keys sorted. A $ref met again inside its own expansion stays a $ref.
// Usage: node scripts/replay-surface.mjs <openapi.yaml>
import fs from 'node:fs';
import {parse} from 'yaml';

const DOCS = new Set([
  'description',
  'summary',
  'title',
  'example',
  'examples',
  'externalDocs',
  '$comment',
]);
const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options', 'trace'];

const spec = parse(fs.readFileSync(process.argv[2], 'utf8'));

function target(ref) {
  if (!ref.startsWith('#/')) throw new Error(`an external $ref ${ref}`);
  const node = ref
    .slice(2)
    .split('/')
    .reduce((n, p) => n?.[p.replace(/~1/g, '/').replace(/~0/g, '~')], spec);
  if (node === undefined) throw new Error(`an unresolved $ref ${ref}`);
  return node;
}

// names: node is a map whose keys are names (properties), never keywords.
function resolve(node, stack = [], names = false) {
  if (Array.isArray(node)) return node.map((n) => resolve(n, stack));
  if (node === null || typeof node !== 'object') return node;
  if (typeof node.$ref === 'string') {
    if (stack.includes(node.$ref)) return {$ref: node.$ref};
    const {$ref, ...siblings} = node;
    const expanded = resolve(target($ref), [...stack, $ref]);
    const rest = resolve(siblings, stack);
    return Object.keys(rest).length ? {allOf: [expanded], ...rest} : expanded;
  }
  const out = {};
  for (const key of Object.keys(node).sort()) {
    if (!names && DOCS.has(key)) continue;
    out[key] = resolve(node[key], stack, !names && key === 'properties');
  }
  return out;
}

const operations = {};
for (const [path, item] of Object.entries(spec.paths)) {
  for (const method of METHODS) {
    const op = item[method];
    if (!op || !(op['x-replayable'] || op.operationId === 'replaySyncActions')) continue;
    const params = new Map();
    for (const p of [...(item.parameters ?? []), ...(op.parameters ?? [])]) {
      const r = resolve(p);
      params.set(`${r.in} ${r.name}`, r);
    }
    const extensions = Object.fromEntries(
      Object.entries(op).filter(([k]) => k.startsWith('x-')),
    );
    operations[op.operationId] = resolve({
      method: method.toUpperCase(),
      path,
      ...extensions,
      parameters: [...params.keys()].sort().map((k) => params.get(k)),
      requestBody: op.requestBody ?? null,
    });
  }
}

const sorted = Object.fromEntries(Object.keys(operations).sort().map((k) => [k, operations[k]]));
process.stdout.write(JSON.stringify({version: spec.info.version, operations: sorted}, null, 2) + '\n');
