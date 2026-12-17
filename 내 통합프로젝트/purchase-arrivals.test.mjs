import test from 'node:test';
import assert from 'node:assert/strict';
import {purchaseDeliveries,collectPurchaseArrivals} from './purchase-arrivals.mjs';
import {arrivalGuide} from './arrival-guide.mjs';
const day='2026-12-14';
const columns=['사업단위','구매거래처','납품번호','납품일','품번','단위','납품수량','입고여부'].map(label=>({label}));
const row=['당진공장','공급업체','DELIVERY1',day,'PART','EA','1,000','미입고'];
const table={columns,rows:[row]};
test('validates exact query scope and rejects ambiguous or malformed rows',()=>{
  assert.equal(purchaseDeliveries(table,day,'PART','EA','당진공장')[0].quantity,1000);
  for(const [index,value] of [[0,'다른공장'],[3,'2026-12-13'],[4,'OTHER'],[5,'KG'],[6,'-5'],[7,'알수없음']]) {
    const changed=[...row];changed[index]=value;
    assert.throws(()=>purchaseDeliveries({columns,rows:[changed]},day,'PART','EA','당진공장'));
  }
});
test('queries only shortage parts with same-day date filters, distinguishing failure from no results',async()=>{
  const calls=[];
  const parts=[{code:'PART',unit:'EA',shortage:23},{code:'EMPTY',unit:'EA',shortage:2},{code:'FAIL',unit:'EA',shortage:1},{code:'ENOUGH',unit:'EA',shortage:0}];
  const result=await collectPurchaseArrivals(null,day,parts,{query:async(page,report,filters)=>{
    calls.push(filters);
    const code=filters.textFields[0][1];
    if(code==='FAIL') throw new Error('조회 시간 초과');
    return code==='EMPTY'?{columns,rows:[]}:table;
  }});
  assert.equal(calls.length,3);
  assert.deepEqual(calls[0].dates.map(item=>item[1]),[day,day]);
  assert.deepEqual(result.items.map(item=>item.status),['found','not-found','error']);
  assert.deepEqual(result.items[2].deliveries,[]);
});
test('received deliveries do not inflate expected arrivals',()=>{
  const pending=purchaseDeliveries(table,day,'PART','EA','당진공장');
  const received={...pending[0],deliveryNo:'D2',quantity:500,receiptStatus:'입고완료'};
  const [guide]=arrivalGuide({rows:[{code:'PART',unit:'EA',shortage:23}]},{day,team:'dangjin-1',items:[{code:'PART',status:'found',deliveries:[...pending,received]}]},day,'dangjin-1');
  assert.equal(guide.statementQuantity,1000);
});
test('normalizes ERP receipt checkboxes without treating received quantity as pending',()=>{
  for(const [raw,expected] of [['TRUE','입고완료'],['FALSE','미입고']]) {
    const changed=[...row];changed[7]=raw;
    assert.equal(purchaseDeliveries({columns,rows:[changed]},day,'PART','EA','당진공장')[0].receiptStatus,expected);
  }
});

import {withErpScope} from './erp-scope.mjs';
test('team 2 routes H only to external and separates mixed receipts',async()=>{
  const team='dangjin-2';
  const rows=['H001','PART'].map(code=>({code,unit:'EA',shortage:10}));
  const calls=[];
  const query=async(_,def,filters)=>{
    calls.push([def.id,filters.textFields[0][0]]);
    if(def.id==='501586') return table;
    return {columns:['외주납품번호','외주납품일','외주거래처','진행상태','외주품번호','납품수량'].map(label=>({label})),
      rows:[['D1',day,'A','입고완료','H001','500.00'],['D2',day,'B','미입고','H001','300']]};
  };
  const result=await withErpScope({id:team,factory:'당진공장'},()=>collectPurchaseArrivals(null,day,rows,{query}));
  assert.deepEqual(calls,[['501631','#txtOSPAssyNo_txt'],['501586','#txtItemNo_txt']]);
  const [external,purchase]=arrivalGuide({rows},result,day,team);
  assert.equal(external.receivedQuantity,500);
  assert.equal(external.statementQuantity,300);
  assert.deepEqual(external.pendingSuppliers,['B']);
  assert.equal(purchase.statementQuantity,1000);
});
test('ordinary received purchases show quantity without ETA',()=>{
  const item={code:'PART',status:'found',deliveries:[{...purchaseDeliveries(table,day,'PART','EA','당진공장')[0],receiptStatus:'입고완료'}]};
  const [part]=arrivalGuide({rows:[{code:'PART',unit:'EA',shortage:50}]},{day,team:'dangjin-1',items:[item]},day,'dangjin-1');
  assert.deepEqual([part.receivedQuantity,part.statementQuantity,part.pendingSuppliers],[1000,0,[]]);
});
