import test from 'node:test';
import assert from 'node:assert/strict';
import { openProductionReport } from './ksystem.mjs';

function menuPage({searchVisible = false, matches = 1, alreadyOpen = false} = {}) {
  const actions = [];
  const result = {
    filter() { return this; },
    first() { return this; },
    async waitFor() {},
    async count() { return matches; },
    async click() { actions.push('open report'); },
  };
  const page = {locator(selector) {
    if (/Favorite|SectionTile|ShortCut/.test(selector)) throw new Error('Favorites must not be used');
    if (selector === '#inputProgramQuery') return {
      async isVisible() { return searchVisible; },
      async fill(value) { actions.push(['search', value]); },
      async press(value) { actions.push(['key', value]); },
    };
    if (selector === '#btnProgramQueryArea a') return {async click() { actions.push('show search'); }};
    if (selector === '#pageProgramQueryArea') return {
      getByText(name, options) {
        assert.equal(name, '작업실적조회');
        assert.equal(options.exact, true);
        return result;
      },
    };
    if (selector === '#TopOpenPageList li') return {
      filter() { return this; }, locator() { return {
        async count() { return alreadyOpen ? 1 : 0; },
        async click() { actions.push('close existing'); },
      }; },
    };
    if (selector === '#TopOpenPageList') return {getByText() { return {async click() { actions.push('activate existing'); }}; }};
    if (selector === 'iframe[id="501504_iframe"]') return {
      async waitFor({state}) { actions.push(['frame', state]); },
    };
    throw new Error('Unexpected selector: ' + selector);
  }};
  return {page, actions};
}

test('opens production report through menu search with no favorites', async () => {
  const {page, actions} = menuPage();
  await openProductionReport(page);
  assert.deepEqual(actions, ['show search', ['search','작업실적조회'], ['key','Enter'], 'open report', ['frame','attached']]);
});

test('reopens an existing report and uses the visible search field', async () => {
  const {page, actions} = menuPage({searchVisible:true, alreadyOpen:true});
  await openProductionReport(page);
  assert.deepEqual(actions.slice(0,3), ['activate existing', 'close existing', ['frame','detached']]);
  assert.equal(actions.includes('show search'), false);
  assert.equal(actions.includes('open report'), true);
});

test('does not select an arbitrary report when menu matches are ambiguous', async () => {
  const {page, actions} = menuPage({matches:2});
  await assert.rejects(openProductionReport(page), /작업실적조회/);
  assert.equal(actions.includes('open report'), false);
});
