import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

const source = await fs.readFile(new URL('../public/nav.js', import.meta.url), 'utf8');
function navigation() {
  const values = new Map();
  const classes = new Set();
  const attributes = new Map();
  const sub = {classList: {toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); }}};
  const link = {setAttribute(name, value) { attributes.set(name, value); }};
  const context = vm.createContext({
    localStorage: {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)},
    document: {getElementById: () => sub, querySelector: () => link}
  });
  vm.runInContext(source, context);
  return {context, values, classes, attributes};
}
test('submenu toggles persist the same visibility that is rendered', () => {
  const {context, values, classes, attributes} = navigation();
  vm.runInContext("toggleSubnav('docker')", context);
  assert(classes.has('nav-open'));
  assert.equal(attributes.get('aria-expanded'), 'true');
  assert.equal(JSON.parse(values.get('panel-nav-tree-manual')).docker, true);
  vm.runInContext("toggleSubnav('docker')", context);
  assert(classes.has('nav-closed'));
  assert.equal(attributes.get('aria-expanded'), 'false');
  assert.equal(JSON.parse(values.get('panel-nav-tree-manual')).docker, undefined);
});
test('forced submenu expansion repairs collapsed state and tolerates damaged storage', () => {
  const {context, values, classes} = navigation();
  values.set('panel-nav-tree-manual', '{invalid');
  vm.runInContext("toggleSubnav('docker', false)", context);
  assert(classes.has('nav-closed'));
  vm.runInContext("toggleSubnav('docker', true)", context);
  assert(classes.has('nav-open'));
  assert.deepEqual(JSON.parse(values.get('panel-nav-tree-manual')), {docker:true});
});
test('initializing a deep-linked menu starts collapsed despite saved expanded state', () => {
  const {context, values, classes, attributes} = navigation();
  values.set('panel-nav-tree-manual', '{"ftp":true}');
  vm.runInContext(`
    const sub = document.getElementById('subnav-ftp');
    sub.className = 'ftp-subnav';
    sub.id = 'subnav-ftp';
    const parent = document.querySelector('parent');
    parent.dataset = {view:'ftp'};
    parent.querySelector = () => ({});
    const nav = {dataset:{},addEventListener(){},querySelectorAll(selector){return selector.includes('nav-link')?[parent]:[sub];}};
    document.querySelector = selector => selector === '#sidebar nav' ? nav : parent;
    initNavTree();
  `, context);
  assert(classes.has('nav-closed'));
  assert.equal(attributes.get('aria-expanded'), 'false');
  assert.deepEqual(JSON.parse(values.get('panel-nav-tree-manual')), {});
});
