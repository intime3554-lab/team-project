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
