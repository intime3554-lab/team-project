import test from 'node:test';
import assert from 'node:assert/strict';
import {registeredProductionRows} from './erp-metrics.mjs';

function parse(delivery,production,legacy='',total='8') {
  const columns=['구분','품번','정규계획','사내재고','12월15일'].map(label=>({label}));
  const rows=[
    ['납품계획',delivery,legacy,'',''],
    ['생산계획',production,'','','8'],
    ['예상재고','','','5',''],
    ['생산계획','TOTAL','','',total]
  ];
  return registeredProductionRows({columns,rows},'2026-12-15','151P22');
}
test('reads explicit part numbers without hyphens from either plan row',()=>{
  for (const [a,b] of [['ABC123',''],['','ABC123'],['ABC123','ABC123']]) {
    assert.deepEqual(parse(a,b),[{code:'ABC123',workCenter:'151P22',unit:'EA',quantity:8,openingStock:5}]);
  }
});
test('retains legacy plan code parsing',()=>{
  assert.equal(parse('','','AA-123')[0].code,'AA-123');
});
test('rejects ambiguous or missing codes and mismatched totals',()=>{
  assert.throws(()=>parse('ABC','XYZ'),/품번이 일치/);
  assert.throws(()=>parse('',''),/품번을 확인/);
  assert.throws(()=>parse('ABC','','','9'),/합계가 일치/);
});
