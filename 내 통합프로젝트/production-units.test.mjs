import test from 'node:test';
import assert from 'node:assert/strict';
import {productionUnits} from './production-units.mjs';
import {Store,aggregate} from './store.mjs';

const day='2026-12-16', team='dangjin-4';
const row=(code,unit,workCenter='A')=>({code,unit,workCenter,quantity:12});
test('EA requires the same team, date, product and no conflicting units',()=>{
  const input=[row('A','단위 미표시'),row('A','EA'),row('B',''),row('C','KG'),row('C',null)];
  const result=productionUnits(team,day,input);
  assert.equal(result[0].unit,'EA');
  assert.equal(input[0].unit,'단위 미표시');
  assert.deepEqual(result.slice(1),input.slice(1));
  assert.deepEqual(productionUnits('dangjin-1',day,input),input);
  assert.equal(productionUnits(team,day,[...input,row('A','KG')])[0].unit,'단위 미표시');
  assert.equal(productionUnits(team,day,[input[0],{...input[1],day:'2026-12-15'}])[0].unit,'단위 미표시');
});
test('daily reads infer before filtering, preserve repeats and never rewrite source rows',()=>{
  const store=new Store(':memory:',(date,rows)=>productionUnits(team,date,rows));
  try {
    const missing=row('X','단위 미표시','LINE-2');
    const rows=[row('X','EA','LINE-1'),missing,missing];
    store.success(day,rows);
    store.success(day,rows);
    store.success('2026-12-15',[missing]);
    assert.deepEqual(aggregate(store.report('2026-12-15',day).rows),{'단위 미표시':12,EA:36});
    assert.deepEqual(aggregate(store.report(day,day,'LINE-2').rows),{EA:24});
    assert.deepEqual(JSON.parse(store.db.prepare('SELECT payload FROM snapshots WHERE day=?').get(day).payload),rows);
  } finally {store.db.close()}
});
