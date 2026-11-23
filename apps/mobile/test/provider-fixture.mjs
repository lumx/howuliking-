import { register } from 'node:module';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

export function registerProvider(filename, bridges) {
  register('data:text/javascript,' + encodeURIComponent(`
  import ts from ${JSON.stringify(import.meta.resolve('typescript'))};
  import { readFile } from 'node:fs/promises';
  const bridges = ${JSON.stringify(bridges)};
  export function resolve(name, context, next) {
    if (!Object.hasOwn(bridges, name)) return next(name, context);
    return { url: 'data:text/javascript,' + encodeURIComponent(bridges[name]), shortCircuit: true };
  }
  export async function load(url, context, next) {
    if (!url.endsWith(${JSON.stringify(filename)})) return next(url, context);
    const source = await readFile(new URL(url), 'utf8');
    const js = ts.transpileModule(source, {compilerOptions:{target:ts.ScriptTarget.ES2022,
      module:ts.ModuleKind.ESNext, jsx:ts.JsxEmit.ReactJSX}});
    return {format:'module', source:js.outputText, shortCircuit:true};
  }`));
}

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const ownerDocument = { nodeType: 9, addEventListener() {}, documentElement: {} };
ownerDocument.defaultView = globalThis.window = { document: ownerDocument, HTMLIFrameElement: class {} };

export async function mountProvider(Provider, useControls, props = {}) {
  // The fixture providers have no native views. React DOM only needs an event target for its empty root.
  const root = createRoot({ nodeType: 1, tagName: 'DIV', ownerDocument, addEventListener() {} });
  let state;
  function ReadControls() { state = useControls(); return null; }
  await act(async () => root.render(createElement(Provider, props, createElement(ReadControls))));
  return { get state() { return state; }, close: () => act(async () => root.unmount()) };
}
