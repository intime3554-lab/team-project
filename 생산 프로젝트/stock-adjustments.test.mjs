import test from 'node:test';
import assert from 'node:assert/strict';
import {allocateEs100Stock,verifiedComponentStock} from './stock-adjustments.mjs';

test('ES100 transfers at most the same-day surplus and conserves total stock',()=>{
  const main={day:'2026-12-15',code:'H28600-ES100',workCenter:'153K30 : MAIN',unit:'EA',openingStock:50,targetDelivery:42,quantity:8};
  const half={...main,code:'H28600-ES100_H',workCenter:'153K31 : HALF',openingStock:0,targetDelivery:12,quantity:-12};
  allocateEs100Stock([main,{...half,day:'2026-12-14'}]);
  assert.equal(main.sharedStockAdjustment,undefined);
  allocateEs100Stock([main,half]);
  assert.deepEqual([main.quantity,half.quantity,half.sharedStockAdjustment],[0,-4,8]);
});
test('supplier views never double count or override a known inventory total',()=>{
  const item={total:null,line:null,required:12,raw:5};
  const view={line:7,raw:5,quantity:12};
  assert.equal(verifiedComponentStock(item,[view,view]).quantity,12);
  assert.equal(verifiedComponentStock({...item,required:13},[view,view]),null);
  assert.equal(verifiedComponentStock({...item,total:0},[view]),null);
  assert.equal(verifiedComponentStock(item,[view,{...view,raw:4}]),null);
});
