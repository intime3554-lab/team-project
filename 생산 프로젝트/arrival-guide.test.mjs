import test from 'node:test';
import assert from 'node:assert/strict';
import {arrivalGuide} from './arrival-guide.mjs';
const stock={rows:[{code:'PART',unit:'EA',shortage:23},{code:'ENOUGH',unit:'EA',shortage:0}]};
const delivery={day:'2026-12-14',code:'PART',unit:'EA',supplier:'Supplier',deliveryNo:'D1',quantity:1000,receiptStatus:'미입고'};
const verification={day:'2026-12-14',team:'dangjin-1',items:[{code:'PART',status:'found',checkedAt:'2026-12-14T01:00:00Z',deliveries:[delivery]}]};
test('joins only real shortage items to exact-day exact-part observations',()=>{
  const [row]=arrivalGuide(stock,verification,'2026-12-14','dangjin-1');
  assert.equal(arrivalGuide(stock,verification,'2026-12-14','dangjin-1').length,1);
  assert.equal(row.status,'found');assert.equal(row.statementQuantity,1000);
  assert.equal(Object.hasOwn(row,'arrivalTime'),false);
});
test('prior-day or different-team observations are not reused',()=>{
  for(const [day,team] of [['2026-12-15','dangjin-1'],['2026-12-14','dangjin-2']]) {
    const [row]=arrivalGuide(stock,verification,day,team);
    assert.equal(row.status,'not-checked');assert.equal(row.statementQuantity,null);
  }
});
test('mismatched part, date or unit is not treated as confirmed',()=>{
  for(const change of [{code:'OTHER'},{day:'2026-12-13'},{unit:'KG'}]) {
    const snapshot={...verification,items:[{...verification.items[0],deliveries:[{...delivery,...change}]}]};
    assert.equal(arrivalGuide(stock,snapshot,'2026-12-14','dangjin-1')[0].status,'not-checked');
  }
});
test('no result, unqueried and query failure remain distinct',()=>{
  assert.equal(arrivalGuide(stock,null,'2026-12-14','dangjin-1')[0].status,'not-checked');
  for(const status of ['not-found','error']) {
    const snapshot={...verification,items:[{code:'PART',status,message:'Failed'}]};
    assert.equal(arrivalGuide(stock,snapshot,'2026-12-14','dangjin-1')[0].status,status);
  }
});
