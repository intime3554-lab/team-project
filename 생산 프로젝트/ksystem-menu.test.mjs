import test from 'node:test';
import assert from 'node:assert/strict';
import { openProductionReport } from './ksystem.mjs';

function menuPage({searchVisible = false, expandedVisible = false, matches = 1, alreadyOpen = false, tabVisible=true} = {}) {
  const actions = [];
  const result = {
    filter() { return this; },
    first() { return this; },
    async waitFor() {},
    async count() { return matches; },
    async click() { actions.push('open report'); },
  };
  const page = {getByRole(){return {async click(){actions.push('show search');searchVisible=true;}};},frameLocator(){return {locator(){return {async waitFor(){actions.push('ready existing');}};}};},locator(selector) {
    if (/Favorite|SectionTile|ShortCut/.test(selector)) throw new Error('Favorites must not be used');
    if (selector === '#inputProgramQuery') return {
      async isVisible() { return searchVisible; },
      async fill(value) { actions.push(['search', value]); },
      async press(value) { actions.push(['key', value]); },
    };
    if (selector === '#inputQeuryAreaText') return {
      async isVisible(){return expandedVisible;},
      async fill(value){actions.push(['search',value]);},
    };
    if(selector === '#btnProgramQeuryArea') return {async click(){actions.push('search expanded');}};
    if (selector === '#btnProgramQueryArea a') return {async click() { actions.push('show search'); }};
    if (selector === '#pageProgramQueryArea a') return result;
    if (selector === '#TopOpenPageList li') return {
      filter() { return this; }, locator() { return {
        async count() { return alreadyOpen ? 1 : 0; },
        async click() { actions.push('close existing'); },
      }; },
    };
    if (selector === '#TopOpenPageList') return {getByText() { return {async isVisible(){return tabVisible;},async click() { actions.push('activate existing'); }}; }};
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

test('reuses an existing report without closing it or losing its session', async () => {
  const {page, actions} = menuPage({searchVisible:true, alreadyOpen:true});
  await openProductionReport(page);
  assert.deepEqual(actions, ['activate existing','ready existing']);
  assert.equal(actions.includes('show search'), false);
  assert.equal(actions.includes('close existing'), false);
});

test('uses expanded menu search without toggling it closed',async()=>{
  const {page,actions}=menuPage({expandedVisible:true});
  await openProductionReport(page);
  assert.equal(actions.includes('show search'),false);
  assert.equal(actions.includes('search expanded'),true);
  assert.equal(actions.includes('open report'),true);
});
test('opens a hidden overflow tab through menu search',async()=>{
  const {page,actions}=menuPage({alreadyOpen:true,tabVisible:false,expandedVisible:true});
  await openProductionReport(page);
  assert.equal(actions.includes('activate existing'),false);
  assert.equal(actions.includes('open report'),true);
});

test('does not select an arbitrary report when menu matches are ambiguous', async () => {
  const {page, actions} = menuPage({matches:2});
  await assert.rejects(openProductionReport(page), /작업실적조회/);
  assert.equal(actions.includes('open report'), false);
});
