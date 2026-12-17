import {erpScope} from './erp-scope.mjs';
import {inspectReport} from './erp-metrics.mjs';

// This adapter opens a query screen, fills search conditions and clicks only 조회.
const report={name:'구매납품품목조회',id:'501586',grid:'#SS_c',factory:'#cmbBizUnit_ul'};
const external={...report,name:'외주납품품목조회',id:'501631'};
function externalDeliveries(table,day,code,unit,factory) {
  const names={'외주거래처':'구매거래처','외주납품번호':'납품번호','외주납품일':'납품일','외주품번호':'품번','납품단위':'단위'};
  const columns=table.columns.map(({label})=>({label:names[label] ?? label}));
  // Factory is scoped by the required selector. Some grids omit the item unit.
  const defaults=[];
  for(const [label,value] of [['사업단위',factory],['단위',unit]]) {
    if(columns.some(c=>c.label===label)) continue;
    if(!value) throw new Error(label+' 확인 필요');
    columns.push({label});
    defaults.push(value);
  }
  const rows=table.rows.filter(row=>row.some(x=>x!=='' && x!=null && x!==false)).map(row=>[...row,...defaults]);
  return purchaseDeliveries({columns,rows},day,code,unit,factory);
}

export function purchaseDeliveries(table,day,code,unit,factory) {
  const col=label=>{
    const labels=label==='입고여부'?['입고여부','입고상태','진행상태']:[label];
    const matches=table.columns.flatMap((item,i)=>labels.includes(item.label)?[i]:[]);
    if(matches.length!==1) throw new Error('구매납품 조회 결과 열 확인 필요: '+label);
    return matches[0];
  };
  const indexes=Object.fromEntries(['사업단위','구매거래처','납품번호','납품일','품번','단위','납품수량','입고여부'].map(label=>[label,col(label)]));
  const output=[];
  for(const row of table.rows) {
    if(row.some(value=>value==='TOTAL') || row.every(value=>value==='')) continue;
    const value=label=>String(row[indexes[label]]??'').trim();
    if(value('사업단위')!==factory || value('품번')!==code || value('납품일').replaceAll(/[-./]/g,'')!==day.replaceAll('-','') || value('단위')!==unit) throw new Error('구매납품 조회 품번·날짜·사업단위·단위 불일치');
    const amount=value('납품수량');
    const receipt=value('입고여부');
    const receiptStatus=['TRUE','true','1'].includes(receipt)?'입고완료':['FALSE','false','0'].includes(receipt)?'미입고':receipt;
    if(!/^\d+(?:,\d{3})*(?:\.\d+)?$/.test(amount) || !value('구매거래처') || !value('납품번호') || !['미입고','입고','입고완료','부분입고'].includes(receiptStatus)) throw new Error('구매납품 조회 필수 정보 또는 입고 상태 확인 실패');
    const quantity=Number(amount.replaceAll(',',''));
    if(!Number.isFinite(quantity) || quantity>Number.MAX_SAFE_INTEGER) throw new Error('납품수량 범위 초과');
    output.push({day,code,unit,quantity,supplier:value('구매거래처'),deliveryNo:value('납품번호'),receiptStatus,businessUnit:factory});
  }
  return output;
}

export async function collectPurchaseArrivals(page,day,components,{query=inspectReport}={}) {
  const items=[];
  const shortages=[...new Map(components.filter(row=>row.shortage>0).map(row=>[row.code,row])).values()];
  for(const part of shortages) {
    const checkedAt=new Date().toISOString();
    const osp=erpScope().id==='dangjin-2' && part.code.startsWith('H');
    const source=osp?external:report;
    try {
      const table=await query(page,source,{dates:[[osp?'#datDelvDate_dat':'#datDelvDateFr_dat',day],['#datDelvDateTo_dat',day]],textFields:[[osp?'#txtOSPAssyNo_txt':'#txtItemNo_txt',part.code]]},{empty:true,existingRows:true});
      const deliveries=(osp?externalDeliveries:purchaseDeliveries)(table,day,part.code,part.unit,erpScope().factory);
      items.push({source:source.name,code:part.code,status:deliveries.length?'found':'not-found',checkedAt,deliveries});
    } catch(error) {
      items.push({source:source.name,code:part.code,status:'error',checkedAt,deliveries:[],message:error.message.split('\n')[0]});
    }
  }
  return {day,team:erpScope().id,source:[...new Set(items.map(item=>item.source))].join(' / ') || report.name,items};
}
