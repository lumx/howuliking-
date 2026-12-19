import { readFileSync } from 'node:fs';
import { load, JSON_SCHEMA } from 'js-yaml';

// Spring and the reviewer tools keep the full contract. User reports and appeals
// live outside /moderation and must remain available to signed-in mobile users.
const spec = load(readFileSync('backend/openapi/openapi.yaml', 'utf8'), { schema: JSON_SCHEMA });
// Older clients still use exact lookup. This app searches instead.
delete spec.paths['/v1/people/lookup'];
for (const path of Object.keys(spec.paths)) {
  if (/^\/v\d+\/moderation(?:\/|$)/.test(path)) delete spec.paths[path];
}

// Follow references through shared responses, parameters and nested models.
const used = new Set();
function visit(value) {
  if (!value || typeof value !== 'object') return;
  const ref = value.$ref;
  if (ref && !used.has(ref)) {
    used.add(ref);
    const [, , section, name] = ref.split('/');
    const component = spec.components[section]?.[name];
    if (!component || ref !== `#/components/${section}/${name}`) throw new Error(`Unsupported reference: ${ref}`);
    visit(component);
  }
  for (const child of Object.values(value)) visit(child);
}
visit(spec.paths);
for (const name of Object.keys(spec.components.schemas)) {
  if (!used.has(`#/components/schemas/${name}`)) delete spec.components.schemas[name];
}
process.stdout.write(JSON.stringify(spec));
