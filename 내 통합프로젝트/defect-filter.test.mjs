import test from 'node:test';
import assert from 'node:assert/strict';
import {keepDefectRecord} from './defect-filter.mjs';

test('exclude trial and top-end categories only, including historical reason labels',()=>{
  for (const type of ['탑&앤드 불량','양산 Trial','양산 트라이얼 불량']) {
    assert.equal(keepDefectRecord({type}),false);
  }
  assert.equal(keepDefectRecord({reason:'양산 Trial · 확인'}),false);
  assert.equal(keepDefectRecord({type:'용접 불량',reason:'양산 Trial'}),true);
  assert.equal(keepDefectRecord({type:'기타'}),true);
});

import {scopedDefects} from './team-scope.mjs';
test('old server totals are recomputed only for included records',()=>{
  const report={available:true,totals:{EA:5},rows:[{type:'양산 Trial',quantity:2,unit:'EA'},{type:'탑&앤드 불량',quantity:3,unit:'EA'}]};
  assert.deepEqual(scopedDefects(report),{available:true,totals:{},rows:[]});
  const mixed=scopedDefects({...report,rows:[...report.rows,{type:'용접',quantity:4,unit:'EA'}]});
  assert.deepEqual(mixed.totals,{EA:4});
  assert.equal(scopedDefects(mixed),mixed);
  assert.equal(report.rows.length,2);
});
