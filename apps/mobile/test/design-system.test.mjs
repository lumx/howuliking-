import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { motionDuration, motionDurations } from '../src/design-system/motion/tokens.ts';

const mobile = resolve(import.meta.dirname, '..');
const source = resolve(mobile, 'src');
const system = resolve(source, 'design-system');
const tokens = resolve(system, 'tokens');
const assets = resolve(mobile, 'assets');

test('shared controls depend only on UI libraries, design-system modules and artwork', () => {
  const libraries = new Set([
    'react', 'react-native', 'react-native-reanimated', 'react-native-safe-area-context',
    'react-native-svg', 'expo-router',
  ]);
  const violations = [];
  for (const file of readdirSync(system, { recursive: true })) {
    if (!/\.[jt]sx?$/.test(file)) continue;
    const path = resolve(system, file);
    const { importedFiles } = ts.preProcessFile(readFileSync(path, 'utf8'), true, true);
    for (const { fileName: name } of importedFiles) {
      if (libraries.has(name)) continue;
      const target = name.startsWith('@/') ? resolve(source, name.slice(2))
        : name.startsWith('.') ? resolve(dirname(path), name) : '';
      if (target.startsWith(assets + sep) && /\.(json|png|svg)$/.test(target)) continue;
      // A component importing the public entry point would create a cycle.
      const boundary = path.startsWith(tokens + sep) ? tokens : system;
      if (target.startsWith(boundary + sep) && target !== resolve(system, 'ui') && target !== resolve(system, 'ui.ts')) continue;
      violations.push(relative(mobile, path) + ' imports ' + name);
    }
  }
  assert.deepEqual(violations, []);
});

test('routes and features use public design-system entry points', () => {
  const entryPoints = new Set(['art', 'motion', 'tokens', 'ui'].map(name => resolve(system, name)));
  const violations = [];
  for (const root of [source, resolve(mobile, 'app'), resolve(mobile, 'dev')]) {
    for (const file of readdirSync(root, { recursive: true })) {
      const path = resolve(root, file);
      if (!/\.[jt]sx?$/.test(file) || path.startsWith(system + sep)) continue;
      const { importedFiles } = ts.preProcessFile(readFileSync(path, 'utf8'), true, true);
      for (const { fileName: name } of importedFiles) {
        const target = name.startsWith('@/') ? resolve(source, name.slice(2))
          : name.startsWith('.') ? resolve(dirname(path), name) : '';
        if (target.startsWith(system + sep) && !entryPoints.has(target)) {
          violations.push(relative(mobile, path) + ' imports ' + name);
        }
      }
    }
  }
  assert.deepEqual(violations, []);
});

test('motion respects reduced motion without changing normal timing', () => {
  for (const duration of Object.values(motionDurations)) {
    assert.ok(duration > 0);
    assert.equal(motionDuration(duration, false), duration);
    assert.equal(motionDuration(duration, true), 0);
  }
});

test('feature-owned routes only forward their screen and source modules never import routes', () => {
  const routes = resolve(mobile, 'app');
  const screens = {
    'new-round': 'rounds/composer',
    'round/[id]': 'rounds/detail',
    templates: 'templates/library',
    friends: 'friends',
    groups: 'groups',
  };
  for (const [route, feature] of Object.entries(screens)) {
    const file = resolve(routes, route + '.tsx');
    const { statements } = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
    assert.equal(statements.length, 1, route);
    const [entry] = statements;
    assert.ok(ts.isExportDeclaration(entry) && !entry.isTypeOnly, route);
    assert.equal(entry.moduleSpecifier?.text, '@/features/' + feature + '/screen', route);
    assert.deepEqual(entry.exportClause?.elements?.map(specifier => specifier.name.text), ['default'], route);
  }

  for (const file of readdirSync(source, { recursive: true })) {
    if (!/\.[jt]sx?$/.test(file)) continue;
    const path = resolve(source, file);
    const { importedFiles } = ts.preProcessFile(readFileSync(path, 'utf8'), true, true);
    for (const { fileName: name } of importedFiles) {
      const target = name.startsWith('@/') ? resolve(source, name.slice(2))
        : name.startsWith('.') ? resolve(dirname(path), name) : '';
      assert.ok(!target.startsWith(routes + sep), file + ' imports ' + name);
    }
  }
});
