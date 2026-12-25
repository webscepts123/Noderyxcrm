import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parse, renderHtml } from 'noderyx-framework';
import { ThemeManager } from '../app/Services/ThemeManager.js';
import { CmsStore } from '../app/Services/CmsStore.js';
import { CmsController } from '../app/Controllers/CmsController.js';

test('2027 Pro exposes customization on the active theme card', () => {
  const themes = new ThemeManager('tests/no-themes');
  assert.equal(themes.get().name, '2027 Pro');
  assert.equal(themes.get('journal').stylesheet, '/public/cms.css');
  const nodes = parse(readFileSync('resources/views/admin/themes.noderframe', 'utf8'));
  const html = renderHtml(nodes, { themes: themes.cards('default'), pages: [{id:'123',title:'Welcome'}] });
  assert.match(html, /id="customize-pro"/);
  assert.match(html, /value="123">Welcome/);
});

test('Pro homepage uses a published page and falls back when unpublished', async () => {
  const page = {id:'123', type:'page', status:'published', blocks:[{type:'hero'}]};
  const data = {posts:[page],settings:{}};
  const store = {mutate: fn => fn(data), read: () => data, decorate: p => p, publicPosts: () => []};
  await CmsStore.prototype.customizePro.call(store, {homePageId:'123', palette:'ocean', grid:'two'});
  assert.equal(data.settings.proPalette,'ocean');
  const themes = new ThemeManager('tests/no-themes');
  const home = () => CmsController.prototype.home.call({
    shared: () => ({theme:themes.get(),settings:data.settings}),
    store: () => store, themes: () => themes, render: (view, model) => model
  });
  assert.deepEqual((await home()).post.blocks,page.blocks);
  page.status = 'draft';
  assert.deepEqual((await home()).posts,[]);
});
