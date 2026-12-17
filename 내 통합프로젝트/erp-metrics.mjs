import {keepDefectRecord} from './defect-filter.mjs';
import {erpScope} from './erp-scope.mjs';
import { selectProductionDepartment } from './ksystem.mjs';
import { planRows, calculatedBalance, fillOpeningFromStock, nextDayRequirements } from './delivery-balance.mjs';
const timeout = 25000;
const normalize = value => String(value ?? '').trim();
const header = value => normalize(value).replaceAll(/\s/g,'');
const compactDate = value => normalize(value).replaceAll(/[-./]/g,'');
const centerCode = value => normalize(value).split(':')[0].trim();
const approved = value => value === true || value === 1 || value === '1' || value === '처리' || value === 'true';

function quantity(value) {
  const text = normalize(value);
  if (!text) return 0;
  if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) {
    throw new Error('ERP 수량 형식이 올바르지 않습니다.');
  }
  const amount = Number(text.replaceAll(',',''));
  if (!Number.isFinite(amount) || Math.abs(amount) > Number.MAX_SAFE_INTEGER) throw new Error('ERP 수량 범위 초과');
  return amount;
}

function requireColumn(table,label) {
  const matches = table.columns.flatMap((column,index) => column.label === label ? [index] : []);
  if (matches.length !== 1) throw new Error('ERP 결과 열 확인 필요: ' + label);
  return matches[0];
}

export function teamProductCenters(centersTable, routes, day) {
  const name = requireColumn(centersTable,'워크센터');
  const team = requireColumn(centersTable,'생산부서');
  const start = requireColumn(centersTable,'시작일');
  const end = requireColumn(centersTable,'종료일');
  const effective = compactDate(day);
  const centers = new Map(centersTable.rows.filter(row => {
    if (row[team] !== erpScope().department) return false;
    const from = compactDate(row[start]);
    const to = compactDate(row[end]);
    if (!/^\d{8}$/.test(from) || (to && !/^\d{8}$/.test(to))) throw new Error('워크센터 적용 기간 확인 필요');
    return from <= effective && (!to || to >= effective);
  }).map(row => [centerCode(row[name]),normalize(row[name])]).filter(([code]) => code));
  const code = requireColumn(routes,'제품번호');
  const center = requireColumn(routes,'워크센터');
  const products = new Map();
  for (const row of routes.rows) {
    const item = normalize(row[code]);
    const workCenter = centerCode(row[center]);
    if (!item || !centers.has(workCenter)) continue;
    if (!products.has(item)) products.set(item,new Map());
    products.get(item).set(workCenter,centers.get(workCenter));
  }
  if (!centers.size || !products.size) throw new Error(erpScope().department+' 워크센터 또는 배정 품목을 확인할 수 없습니다.');
  return products;
}

export function teamProducts(centersTable,routes,day) {
  return new Set(teamProductCenters(centersTable,routes,day).keys());
}

export function stockRows(table, products, {allowNoMatch=false}={}) {
  const code = requireColumn(table,'품번');
  const name = requireColumn(table,'품명');
  const unit = requireColumn(table,'단위');
  const warehouses = table.columns.flatMap((column,index) =>
    column.label === '재고수량' && column.group && !/합계|소계|총계|TOTAL/i.test(column.group) ? [index] : []);
  if (!warehouses.length || new Set(warehouses.map(i=>table.columns[i].group)).size !== warehouses.length) {
    throw new Error('창고별 재고수량 열을 확인할 수 없습니다.');
  }
  const total = table.rows.filter(row=>row.some(value=>value === 'TOTAL'));
  if (total.length !== 1) throw new Error('ERP 실재고 TOTAL을 확인할 수 없습니다.');
  const details = table.rows.filter(row=>normalize(row[code]));
  for (const index of warehouses) {
    const amount = details.reduce((sum,row)=>sum+quantity(row[index]),0);
    if (Math.abs(amount-quantity(total[0][index])) > 0.005) throw new Error('ERP 창고별 재고 합계가 일치하지 않습니다.');
  }
  const result = details.filter(row=>products.has(normalize(row[code]))).map(row=>({
    code:normalize(row[code]),name:normalize(row[name]),unit:normalize(row[unit]),
    quantity:warehouses.reduce((sum,i)=>sum+quantity(row[i]),0)
  }));
  if ((!allowNoMatch && !result.length) || result.some(row=>!row.name || !row.unit)) throw new Error(erpScope().department+' 실재고 품목이나 단위를 확인할 수 없습니다.');
  return result;
}

export function deliveryRows(table, products, day, kind) {
  const date = requireColumn(table,kind==='국내'?'거래명세서일':'InvoiceDate');
  const code = requireColumn(table,'품번');
  const name = requireColumn(table,'품명');
  const unit = requireColumn(table,kind==='국내'?'판매단위':'단위');
  const amount = requireColumn(table,'수량');
  const confirmed = requireColumn(table,'출고처리');
  const factory = requireColumn(table,'사업단위');
  const type = requireColumn(table,'출고구분');
  const data = [];
  for (const row of table.rows) {
    if (row[factory] === 'TOTAL' || row.every(value=>value==='' || value===false)) continue;
    if (compactDate(row[date]) !== compactDate(day) || row[factory] !== erpScope().factory || !approved(row[confirmed])) {
      throw new Error(kind+' 출고의 처리 상태 또는 ERP 전표일을 확인할 수 없습니다.');
    }
    if (!normalize(row[code]) || !normalize(row[name]) || !normalize(row[unit]) || !normalize(row[amount])) {
      throw new Error(kind+' 출고 품목·단위·수량을 확인할 수 없습니다.');
    }
    if (['판매반품','단가소급'].includes(row[type]) || !products.has(normalize(row[code]))) continue;
    data.push({code:normalize(row[code]),name:normalize(row[name]),unit:normalize(row[unit]),quantity:quantity(row[amount]),source:kind});
  }
  return data;
}

const definitions = {
  ledger:{name:'창고별 수불집계조회',id:'501187',grid:'#SS1_c',factory:'#cmbBizUnit_ul'},
  make:{name:'일자별생산계획등록_wooshin',id:'63120136',grid:'#SS1_c',factory:'#txtBizUnitName_ul'},
  downtime:{name:'비가동실적등록_wooshin',id:'63120194',grid:'#SS1_c',factory:'#cmbBizUnit_ul',search:'비가동'},
  defects:{name:'불량내역현황_wooshin',id:'63120282',grid:'#SS1_c',factory:'#cmbBizUnit_ul',search:'불량'},
  productivity:{name:'품목별 생산성 실적분석(EA MH)_wooshin',id:'63120268',grid:'#SS1_c',factory:'#cmbBizUnit_ul',search:'생산성'},
  plan:{name:'위탁납품계획수정_wooshin',id:'63120109',grid:'#SS1_c',factory:'#fltBizUnitName_ul',search:'납품계획수정'},
  centers:{name:'워크센터등록_wooshin',id:'63120085',grid:'#SS1_c',factory:'#cmbBizUnitName_ul'},
  routes:{name:'제품별공정별워크센터조회',id:'500866',grid:'#SS_c',factory:'#cmbBizUnit_ul'},
  stock:{name:'창고별 재고조회',id:'501179',grid:'#SS1_c',factory:'#txtBizUnitName_ul'},
  componentStock:{name:'상위품목 창고별 재고 조회_wooshin',search:'재고',id:'63120249',grid:'#SS1_c',factory:'#cmbBizUnit_ul'},
  supplierStock:{name:'업체별 현재고 조회_wooshin',search:'재고',id:'63120207',grid:'#SS1_c',factory:'#cmbBizUnit_ul'},
  domestic:{name:'거래명세서품목조회(통합)_wooshin',id:'63140023',grid:'#SS1_c',factory:'#txtBizUnitName_ul',search:'거래명세서'},
  export:{name:'수출Invoice품목조회',id:'501032',grid:'#SS1_c',factory:'#txtBizUnitName_ul',search:'Invoice'}
};

function gridSnapshot(host,{rawNumbers = []} = {}) {
  const win = host.ownerDocument.defaultView;
  const api = win.GC?.Spread?.Sheets;
  const elements = [host,...host.querySelectorAll('div,canvas')];
  const spread = elements.map(element=>api?.findControl?.(element)).find(candidate=>candidate?.getActiveSheet);
  const sheet = spread?.getActiveSheet();
  if (!sheet) return null;
  const columnHeader = api.SheetArea.colHeader;
  const height = sheet.getRowCount(columnHeader);
  const columns = Array.from({length:sheet.getColumnCount()},(_,index)=>{
    const levels = Array.from({length:height},(_,row)=>String(sheet.getText(row,index,columnHeader)??'').replaceAll(/\s/g,'').trim()).filter(Boolean);
    return {label:levels.at(-1)??'',group:levels.length>1?levels[0]:'',index};
  }).filter(column=>column.label);
  const rows = Array.from({length:sheet.getRowCount()},(_,row)=>columns.map(({index,label})=>{
    const raw = sheet.getValue(row,index);
    if (rawNumbers.includes(label) && typeof raw==='number') return String(raw);
    return label==='출고처리' && typeof raw==='boolean' ? raw : String(sheet.getText(row,index)??'').trim() ||
      (label==='출고처리' && raw!=null ? String(raw) : '');
  }));
  return {columns,rows:rows.filter(row=>row.some(value=>value!=='' && value!==false))};
}

async function program(page,def) {
  const existing = page.locator(`iframe[id="${def.id}_iframe"]`);
  if (await existing.count() && await page.locator('#TopOpenPageList').getByText(def.name,{exact:true}).isVisible()) {
    const tab = page.locator('#TopOpenPageList li').filter({hasText:def.name}).locator('#btnCloseOpenPage');
    if (await tab.count() !== 1) throw new Error('ERP 열린 화면 탭 확인 필요: '+def.name);
    // The internal screen may be open but hidden behind another ERP tab.
    await page.locator('#TopOpenPageList').getByText(def.name,{exact:true}).click({timeout});
    if(def.id==='501586' || def.id==='501631') {
      const frame=page.frameLocator(`iframe[id="${def.id}_iframe"]`);
      await page.locator('#divOpenPageLoading').waitFor({state:'hidden',timeout});
      return frame;
    }
    await tab.click({timeout});
    await existing.waitFor({state:'detached',timeout});
  }
  const known = page.locator('#SectionTileMenuList a').getByText(def.name,{exact:true}).filter({visible:true}).first();
  if (await known.isVisible()) await known.click({timeout});
  else {
    let input = page.locator('#inputProgramQuery');
    if (!await input.isVisible()) {
      if(!await page.locator('#inputQeuryAreaText').isVisible()) await page.getByRole('button',{name:'프로그램조회',exact:true}).click({timeout});
      if(await page.locator('#inputQeuryAreaText').isVisible()) input=page.locator('#inputQeuryAreaText');
    }
    await input.fill(def.search??def.name,{timeout});
    if(await page.locator('#inputQeuryAreaText').isVisible()) await page.locator('#btnProgramQeuryArea').click({timeout});
    else await input.press('Enter',{timeout});
    const result = ([definitions.componentStock,definitions.supplierStock].includes(def)
      ? page.locator('#pageProgramQueryArea a').filter({hasText:def.name})
      : def===definitions.stock
      ? page.locator('#pageProgramQueryArea a').filter({hasText:/물류재고.*재고현황창고별 재고조회\s*$/})
      : [definitions.defects,definitions.productivity].includes(def)
      ? page.locator('#pageProgramQueryArea a').filter({hasText:def.name})
      : (def===definitions.downtime ? page.locator('#pageProgramQueryArea') : page).getByText(def.name,{exact:true}))
      .filter({visible:true});
    await (def.name==='워크센터등록_wooshin' || [definitions.downtime,definitions.defects,definitions.productivity].includes(def) ? result.first() : result.last()).click({timeout});
  }
  const frame = page.frameLocator(`iframe[id="${def.id}_iframe"]`);
  await frame.locator(def.factory).waitFor({state:'visible',timeout});
  await page.locator('#divOpenPageLoading').waitFor({state:'hidden',timeout});
  return frame;
}

export async function inspectReport(page,def,filters,{empty=false,existingRows=false,rawNumbers=[]}={}) {
  const frame = await program(page,def).catch(error=>{
    const target = error.message.match(/waiting for (.+)/)?.[1];
    throw new Error(def.name+' 화면 열기 실패. '+(target ?? error.message.split('\n')[0]),{cause:error});
  });
  const selects = [[def.factory,erpScope().factory],...(filters.selects??[])];
  const dates = filters.dates??[];
  const textFields = filters.textFields??[];
  for (const [selector,value] of selects) await frame.locator(selector).selectOption({label:value},{timeout});
  for (const [selector,value] of dates) {
    await frame.locator(selector).fill(value,{timeout});
    await frame.locator(selector).press('Tab',{timeout});
  }
  if (filters.productionTeam) await selectProductionDepartment(page,frame);
  const centerInput = filters.centerCode ? frame.locator('#txtWorkCenterName_txt') : null;
  if (centerInput) {
    await centerInput.fill(filters.centerCode,{timeout});
    await centerInput.press('Tab',{timeout});
    await frame.locator('#txtWorkCenterName_txt').evaluate((element,code)=>{
      if (element.value.split(':')[0].trim()!==code) throw new Error('ERP 워크센터 선택을 확인하세요.');
    },filters.centerCode,{timeout});
  }
  for (const [selector,value] of textFields) {
    await frame.locator(selector).fill(value,{timeout});
    await frame.locator(selector).press('Tab',{timeout});
    if(def===definitions.componentStock && selector==='#txtItemNo_txt') {
      // The code-help blur handler resolves the item asynchronously. A premature
      // query can be rejected locally before any query request is sent.
      await page.locator('#divOpenPageLoading').waitFor({state:'hidden',timeout});
      let stableSince=Date.now();
      const limit=Date.now()+timeout;
      while(Date.now()-stableSince<1000) {
        if(normalize(await frame.locator(selector).inputValue({timeout}))!==value) {
          stableSince=Date.now();
          if(Date.now()>limit) throw new Error('ERP 조회 품번 확정 실패: '+value);
        }
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      await page.locator('#divOpenPageLoading').waitFor({state:'hidden',timeout});
    }
  }
  for (const selector of filters.blank??[]) {
    if (await frame.locator(selector).inputValue({timeout}) !== '') throw new Error('전체 창고 조건을 확인하세요.');
  }
  const grid = frame.locator(def.grid);
  const before = await grid.evaluate(gridSnapshot,{rawNumbers},{timeout});
  const initial = JSON.stringify(before);
  if (existingRows && before?.rows.length && before.columns.some(column=>column.label==='생산부서')) {
    const selectedFactory = normalize(await frame.locator(def.factory).locator('option:checked').textContent({timeout}));
    if (selectedFactory === erpScope().factory) return before;
  }
  let responded = false;
  let responseTime = 0;
  const observedResponses=[];
  const watch = async response=>{
    const request = response.request();
    if(observedResponses.length<12) observedResponses.push({type:request.resourceType(),status:response.status(),path:new URL(response.url()).pathname});
    if (!response.ok() || !['fetch','xhr'].includes(request.resourceType())) return;
    try {
      const url = new URL(request.frame().url());
      if (url.origin!==new URL(response.url()).origin || (url.pathname!=='/' && !url.pathname.endsWith('/'+def.id))) return;
      if (await response.finished()) return;
      const data = await response.text();
      if (/^\s*<!doctype|^\s*<html|<login/i.test(data)) return;
      responded = true;
      responseTime = Date.now();
    } catch {}
  };
  page.on('response',watch);
  try {
    await frame.getByRole('button',{name:'조회',exact:true}).click({timeout});
    const limit = Date.now()+timeout;
    for (;;) {
      const data = await grid.evaluate(gridSnapshot,{rawNumbers},{timeout});
      if (data?.columns.length && (
        (data.rows.length && JSON.stringify(data)!==initial) ||
        (data.rows.length && responded && Date.now()-responseTime>=900) ||
        (empty && !data.rows.length && responded && Date.now()-responseTime>=1200)
      )) {
        for (const [selector,value] of selects) {
          const actual = normalize(await frame.locator(selector).evaluate(element=>element.selectedOptions?.[0]?.label));
          if (actual !== value) throw new Error(def.name+' 선택 조건 '+selector+'이(가) 변경됐습니다. 예상 '+value+', 실제 '+(actual||'미선택'));
        }
        for (const [selector,value] of dates) {
          if (compactDate(await frame.locator(selector).inputValue({timeout})) !== compactDate(value)) throw new Error('ERP 조회 일자가 바뀌었습니다.');
        }
        for (const [selector,value] of textFields) {
          if (normalize(await frame.locator(selector).inputValue({timeout}))!==value) throw new Error('ERP 품번 조건이 바뀌었습니다.');
        }
        if (centerInput && centerCode(await centerInput.inputValue({timeout}))!==filters.centerCode) {
          throw new Error('ERP 워크센터 조건이 바뀌었습니다.');
        }
        if (filters.productionTeam && await frame.locator('#txtDeptName_txt').inputValue({timeout})!==erpScope().department) {
          throw new Error('ERP 조회 생산부서가 일치하지 않습니다.');
        }
        return data;
      }
      if (Date.now()>=limit) {
        console.error('ERP query completion',JSON.stringify({report:def.id,responded,columns:data?.columns.map(column=>column.label),rowCount:data?.rows.length,responses:observedResponses}));
        throw new Error(def.name+'의 새 조회 결과를 확인할 수 없습니다. '+textFields.map(([,value])=>value).join(' / '));
      }
      await new Promise(resolve=>setTimeout(resolve,250));
    }
  } finally {
    page.off('response',watch);
  }
}

export async function collectDowntime(page,day,centers) {
  const rows = [];
  const failures = [];
  const checked = [];
  for (const center of centers) {
    try {
      const code = centerCode(center);
      const table = await inspectReport(page,definitions.downtime,{
        dates:[['#datWorkDate_dat',day]],centerCode:code
      },{empty:true,existingRows:true});
      const reason = requireColumn(table,'비가동코드');
      const minutes = requireColumn(table,'비가동시간(분)');
      const start = requireColumn(table,'비가동시작시간');
      const end = requireColumn(table,'비가동종료시간');
      const memo = requireColumn(table,'적요');
      const records = [];
      for (const row of table.rows) {
        if (!row[reason] && !row[start] && !row[end] && !quantity(row[minutes])) continue;
        if (!row[reason] || !row[start] || !row[end]) throw new Error('비가동 기록의 사유 또는 시간 미확인');
        records.push({workCenter:center,code:row[reason],name:row[reason],unit:'분',quantity:quantity(row[minutes]),
          start:row[start],end:row[end],memo:row[memo]});
      }
      rows.push(...records);
      checked.push(center);
    } catch (error) {
      failures.push(centerCode(center)+' '+error.message.split('\n')[0]);
    }
  }
  return {rows,failures,checked};
}

export async function collectDefects(page,day,production) {
  const dates = ['#datWorkDate_dat','#datWorkDate_10_dat'].map(selector=>[selector,day]);
  const table = await inspectReport(page,definitions.defects,{dates,productionTeam:true},{empty:true});
  const columns = Object.fromEntries(['일자','생산부서','워크센터','품번','품명','불량수량','불량코드','상세내역','구분']
    .map(label=>[label,requireColumn(table,label)]));
  const units = new Map();
  for (const {code,unit} of production) {
    if (!units.has(code)) units.set(code,new Set());
    units.get(code).add(unit);
  }
  const totals = [];
  const rows = table.rows.flatMap(row=>{
    const value = label=>normalize(row[columns[label]]);
    if (value('구분')==='0' && !value('품번') && !value('일자') && !value('생산부서')) {
      totals.push(quantity(value('불량수량')));
      return [];
    }
    if (!value('품번') || !value('불량수량')) {
      if (['일자','생산부서','품번','불량코드','불량수량'].every(label=>!value(label))) return [];
      throw new Error('ERP 불량 내역의 품번 또는 수량을 확인할 수 없습니다.');
    }
    if (compactDate(value('일자'))!==compactDate(day) || value('생산부서')!==erpScope().department) {
      throw new Error('ERP 불량 결과의 일자 또는 생산부서가 일치하지 않습니다.');
    }
    const count = quantity(value('불량수량'));
    if (count===0) return [];
    if (count<0) throw new Error('ERP 불량 수량에 음수가 있습니다.');
    const code = value('품번');
    const itemUnits = units.get(code);
    return [{code,name:value('품명'),workCenter:value('워크센터'),
      unit:itemUnits?.size===1 ? [...itemUnits][0] : '단위 미표시',
      quantity:count,type:value('불량코드'),reason:[value('불량코드'),value('상세내역')].filter(Boolean).join(' · ')}];
  });
  if (table.rows.length && (totals.length!==1 ||
      Math.abs(rows.reduce((sum,row)=>sum+row.quantity,0)-totals[0])>0.005)) {
    throw new Error('ERP 불량 화면의 합계와 상세 수량이 일치하지 않습니다.');
  }
  return rows.filter(keepDefectRecord);
}

export function productivityByCenter(table) {
  const center = requireColumn(table,'워크센터');
  const item = requireColumn(table,'품번');
  const name = requireColumn(table,'품명');
  const output = requireColumn(table,'생산량');
  const rate = requireColumn(table,'총생산성(EA/HR)');
  const operation = requireColumn(table,'가동시간');
  const actualRate = requireColumn(table,'실생산성(EA/HR)');
  const actualOperation = requireColumn(table,'실가동시간');
  const downtime = requireColumn(table,'비가동시간');
  const groups = new Map();
  const totals = [];
  for (const row of table.rows) {
    if (!row[item] && row[name]==='합계') {totals.push(quantity(row[output]));continue;}
    if (!row[item] && row[name]==='평균') continue;
    if (!row[item] || !row[center]) throw new Error('ERP 생산성 결과 품번 또는 워크센터 미확인');
    const workCenter = row[center];
    const code = centerCode(workCenter);
    const produced = quantity(row[output]);
    const totalRate = quantity(row[rate]);
    const runtime = quantity(row[operation]);
    const liveRate = quantity(row[actualRate]);
    const liveTime = quantity(row[actualOperation]);
    const stoppedTime = quantity(row[downtime]);
    if ([produced,totalRate,runtime,liveRate,liveTime,stoppedTime].some(value=>value<0)) {
      throw new Error('ERP 생산성 결과에 음수가 있습니다.');
    }
    const group = groups.get(code) ?? {code,name:workCenter,workCenter,unit:'EA/HR',produced:0,hours:0,
      actualHours:0,downtimeHours:0,unknown:false,actualUnknown:false,downtimeUnknown:false};
    group.produced += produced;
    if (produced>0 && totalRate>0) group.hours += produced/totalRate;
    else if (produced===0) group.hours += runtime;
    else group.unknown = true;
    if (produced>0 && liveRate>0) group.actualHours += produced/liveRate;
    else if (produced===0) group.actualHours += liveTime;
    else group.actualUnknown = true;
    if (normalize(row[downtime])) group.downtimeHours += stoppedTime;
    else group.downtimeUnknown = true;
    groups.set(code,group);
  }
  const records = [...groups.values()];
  if (table.rows.length && (totals.length!==1 ||
      Math.abs(records.reduce((sum,row)=>sum+row.produced,0)-totals[0])>0.005)) {
    throw new Error('ERP 생산성의 생산량 합계와 상세 수량이 일치하지 않습니다.');
  }
  return records.map(row=>({...row,
    quantity:!row.unknown && row.hours>0 ? row.produced/row.hours : null,
    actualProductivity:!row.actualUnknown && row.actualHours>0 ? row.produced/row.actualHours : null,
    downtimeMinutes:row.downtimeUnknown ? null : row.downtimeHours*60
  }));
}

export async function collectProductivity(page,day) {
  const dates = ['#datWorkDateFr_dat','#datWorkDateTo_dat'].map(selector=>[selector,day]);
  const table = await inspectReport(page,definitions.productivity,{
    dates,textFields:[['#txtDeptName_txt',erpScope().department]]
  },{empty:true,rawNumbers:['생산량','가동시간','총생산성(EA/HR)','실생산성(EA/HR)','실가동시간','비가동시간']});
  return productivityByCenter(table);
}

export async function lookupPlantStock(page,day,products) {
  const sheet = await inspectReport(page,definitions.stock,{
    selects:[['#cmbQryType_ul','실재고']],dates:[['#datDateTo_dat',day]],blank:['#txtWHName_txt']
  });
  return stockRows(sheet,products,{allowNoMatch:true});
}

export function warehouseStockTargets(table,products) {
  const code = requireColumn(table,'품번');
  const name = requireColumn(table,'품명');
  const unit = requireColumn(table,'단위');
  const candidates = table.columns.flatMap((column,index)=>
    column.label==='목표재고수량' || column.group==='목표재고수량' ? [index] : []);
  if (candidates.length!==1) throw new Error('ERP 목표재고수량 열을 확인할 수 없습니다.');
  const rows = new Map();
  for (const row of table.rows) {
    if (!products.has(normalize(row[code])) || !normalize(row[candidates[0]])) continue;
    const record = {code:normalize(row[code]),name:normalize(row[name]),unit:normalize(row[unit]),
      quantity:quantity(row[candidates[0]])};
    if (!record.unit || record.quantity<0) throw new Error('ERP 목표재고수량의 단위 또는 범위를 확인하세요.');
    const key = JSON.stringify([record.code,record.unit]);
    if (rows.has(key) && rows.get(key).quantity!==record.quantity) {
      throw new Error('ERP에서 동일 품번의 목표재고수량이 서로 다릅니다. '+record.code);
    }
    rows.set(key,record);
  }
  return [...rows.values()];
}

export async function collectStockTargets(page,day,products) {
  const sheet = await inspectReport(page,definitions.stock,{
    selects:[['#cmbQryType_ul','실재고']],dates:[['#datDateTo_dat',day]],blank:['#txtWHName_txt']
  },{empty:true});
  return warehouseStockTargets(sheet,products);
}

function componentStockRows(table) {
  if (!table.rows.length) return [];
  const code = requireColumn(table,'품번');
  const name = requireColumn(table,'품명');
  const unit = requireColumn(table,'단위');
  const type = requireColumn(table,'품목자산분류');
  const usage = requireColumn(table,'BOM소요수량');
  const index = group=>table.columns.findIndex(column=>column.group===group && column.label==='재고수량');
  const total = index('합계');
  const line = index('생산라인');
  const raw = index('원자재(창고)');
  const outsourced = index('외주품');
  const otherColumns = table.columns.flatMap(({group,label},column)=>
    group && label==='재고수량' && ![total,line,raw,outsourced].includes(column)
      ? [{name:group,column}] : []);
  const read = (row,column)=>column<0 || !normalize(row[column]) ? null : quantity(row[column]);
  const records = new Map();
  for (const row of table.rows) {
    if (!/외주/.test(row[type]) || !normalize(row[code]) || !normalize(row[unit])) continue;
    if (total<0) throw new Error('ERP 합계 재고 열을 확인할 수 없습니다.');
    const component = {code:normalize(row[code]),name:normalize(row[name]),unit:normalize(row[unit]),
      usage:read(row,usage),total:read(row,total),line:read(row,line),raw:read(row,raw),
      outsourced:read(row,outsourced),otherWarehouses:otherColumns.flatMap(({name,column})=>{
        const amount = read(row,column);
        return amount ? [{name,quantity:amount}] : [];
      }).sort((a,b)=>a.name.localeCompare(b.name,'ko'))};
    const key = JSON.stringify([component.code,component.unit]);
    const prior = records.get(key);
    if (prior && JSON.stringify(prior)!==JSON.stringify(component)) {
      throw new Error('동일 외주품의 BOM 또는 재고 내역이 중복되어 확인이 필요합니다. '+component.code);
    }
    records.set(key,component);
  }
  return [...records.values()];
}

export async function collectComponentStock(page,day,products,{onProduct}={}) {
  const components = new Map();
  for (const product of products.filter(row=>row.targetProduction>0)) {
    const code = normalize(product.code).toUpperCase();
    const table = await inspectReport(page,definitions.componentStock,{
      selects:[['#cmbQryType_ul','실재고']],dates:[['#datDateTo_dat',day]],
      textFields:[['#txtItemNo_txt',code]],blank:['#txtWHName_txt']
    },{empty:true,existingRows:true});
    let parts;
    try { parts = componentStockRows(table); }
    catch (error) { throw new Error(code+' · '+error.message,{cause:error}); }
    onProduct?.(code,parts);
    for (const {usage,...part} of parts) {
      const key = JSON.stringify([part.code,part.unit]);
      if (!components.has(key)) components.set(key,{...part,required:0,products:[]});
      const record = components.get(key);
      for (const field of ['total','line','raw','outsourced']) {
        if (record[field]!==part[field]) record[field] = null;
      }
      if (JSON.stringify(record.otherWarehouses)!==JSON.stringify(part.otherWarehouses)) record.otherWarehouses = null;
      const required = usage>0 ? product.targetProduction*usage : null;
      record.required = record.required!==null && required!==null
        ? Math.round((record.required+required)*1e8)/1e8 : null;
      record.products.push({code,unit:product.unit,centers:product.workCenters ?? [],planned:product.targetProduction,usage});
    }
  }
  return [...components.values()].map(row=>({...row,shortage:row.required===null || row.total===null
    ? null : Math.max(0,Math.round((row.required-row.total)*1e8)/1e8)}));
}

export async function collectSupplierStock(page,day,components) {
  if (!components.length) return [];
  const needed = new Set(components.map(row=>JSON.stringify([row.code,row.unit])));
  const table = await inspectReport(page,definitions.supplierStock,{
    dates:[['#datBaseDate_dat',day]],blank:['#txtCustSeq_txt','#txtWHTypeSeq_ul','#txtItemSeqFr_txt']
  },{empty:true});
  const code = requireColumn(table,'품번');
  const unit = requireColumn(table,'단위');
  const vendor = requireColumn(table,'공급업체');
  const vendorId = requireColumn(table,'공급업체내부코드');
  const total = requireColumn(table,'현재고합계');
  const line = table.columns.findIndex(column=>column.group===erpScope().factory && column.label==='생산라인');
  const raw = table.columns.findIndex(column=>column.group===erpScope().factory && column.label==='원자재(창고)');
  const otherColumns = table.columns.flatMap(({group,label},index)=>
    group===erpScope().factory && label!==group && index!==line && index!==raw ? [{label,index}] : []);
  const read = (row,column)=>column<0 || !normalize(row[column]) ? null : quantity(row[column]);
  const rows = new Map();
  for (const row of table.rows) {
    const item = normalize(row[code]), uom = normalize(row[unit]), supplier = normalize(row[vendor]);
    if (!needed.has(JSON.stringify([item,uom])) || !supplier) continue;
    const otherWarehouses = otherColumns.flatMap(({label,index})=>{
      const amount = read(row,index);
      return amount!==null ? [{name:label,quantity:amount}] : [];
    });
    const record = {code:item,unit:uom,supplier,quantity:read(row,total),line:read(row,line),raw:read(row,raw),otherWarehouses};
    const key = JSON.stringify([item,uom,normalize(row[vendorId]),record.quantity,record.line,record.raw,otherWarehouses]);
    rows.set(key,record);
  }
  return [...rows.values()];
}

export function closingStockRows(table) {
  const item = requireColumn(table,'품번');
  const unit = requireColumn(table,'단위');
  const warehouse = requireColumn(table,'창고코드');
  const locationName = table.columns.findIndex(column=>column.label==='창고명');
  const opening = requireColumn(table,'이월수량');
  const received = requireColumn(table,'입고수량');
  const issued = requireColumn(table,'출고수량');
  const balance = requireColumn(table,'재고수량');
  const totals = table.rows.filter(row=>row.some(value=>/^(TOTAL|합계)$/i.test(normalize(value))));
  const details = table.rows.filter(row=>normalize(row[item]) && !totals.includes(row));
  if (!details.length && table.rows.length===0) return [];
  if (totals.length!==1 || !details.length) throw new Error('ERP 수불집계의 상세행 또는 합계를 확인할 수 없습니다.');
  const rows = details.map(row=>{
    const code = normalize(row[item]);
    const uom = normalize(row[unit]);
    const location = normalize(row[warehouse]);
    const initial = quantity(row[opening]);
    const inbound = quantity(row[received]);
    const outbound = quantity(row[issued]);
    const closing = quantity(row[balance]);
    if (!uom || !location || Math.abs(initial+inbound-outbound-closing)>0.005) {
      throw new Error('ERP 수불집계 창고 마감수량 검증 실패. '+code);
    }
    return {code,unit:uom,warehouse:location,...(locationName<0 ? {} : {warehouseName:normalize(row[locationName])}),
      opening:initial,inbound,outbound,quantity:closing};
  });
  for (const [field,column] of [['opening',opening],['inbound',received],['outbound',issued],['quantity',balance]]) {
    if (Math.abs(rows.reduce((sum,row)=>sum+row[field],0)-quantity(totals[0][column]))>0.005) {
      throw new Error('ERP 수불집계 상세 합계가 일치하지 않습니다.');
    }
  }
  return rows;
}

export async function lookupClosingStock(page,day,code) {
  const dates = ['#datDateFr_dat','#datDateTo_dat'].map(selector=>[selector,day]);
  const sheet = await inspectReport(page,definitions.ledger,{
    selects:[['#cmbQryType_ul','실재고']],dates,blank:['#txtWHName_txt'],
    textFields:code ? [['#txtItemNo_txt',code]] : []
  },{empty:!!code});
  const rows = closingStockRows(sheet);
  return code ? rows.filter(row=>row.code===code) : rows;
}

export function registeredProductionRows(table,day,workCenter) {
  const kind = requireColumn(table,'구분');
  const inHouse = requireColumn(table,'사내재고');
  const partNumber = table.columns.findIndex(column=>column.label==='품번');
  const itemColumns = ['정규계획','수정계획','생산실적'].flatMap(label=>
    table.columns.flatMap((column,index)=>column.label===label?[index]:[]));
  if (!itemColumns.length) throw new Error('생산품번 표시 열을 확인할 수 없습니다.');
  const [,month,date] = day.split('-');
  const daily = table.columns.flatMap((column,index)=>{
    const match = /^(\d{1,2})월(\d{1,2})일(?:\(.*\))?$/.exec(column.label);
    return match && Number(match[1])===Number(month) && Number(match[2])===Number(date) ? [index] : [];
  });
  if (daily.length!==1) throw new Error('생산계획에서 선택일 열을 확인할 수 없습니다.');
  const records = [];
  const totals = [];
  let code = '';
  let current;
  for (const row of table.rows) {
    if (row.some(value=>value==='합계' || value==='TOTAL')) {
      if (row[kind]==='생산계획') totals.push(quantity(row[daily[0]]));
      code = '';
      current = undefined;
      continue;
    }
    if (row[kind]==='납품계획') {
      current = undefined;
      code = normalize(row[partNumber]) || ([...itemColumns.map(index=>normalize(row[index])),...row.map(normalize)]
        .find(value=>/^[A-Z0-9][A-Z0-9 ._]*-[A-Z0-9 ._/-]+$/i.test(value)) ?? '');
    } else if (row[kind]==='생산계획') {
      const explicit = normalize(row[partNumber]);
      if (explicit && code && explicit!==code) throw new Error('ERP 납품계획과 생산계획의 품번이 일치하지 않습니다. '+workCenter);
      code = explicit || code;
      if (!code) throw new Error('생산계획 행의 품번을 확인할 수 없습니다. '+workCenter);
      const plan = quantity(row[daily[0]]);
      if (plan<0) throw new Error('음수 생산계획 수량을 확인하세요. '+code);
      current = {code,workCenter,unit:'EA',quantity:plan,openingStock:null};
      records.push(current);
    } else if (row[kind]==='예상재고' && current) {
      if (normalize(row[inHouse])) current.openingStock = quantity(row[inHouse]);
    }
  }
  if (!records.length && table.rows.length) {
    const placeholderOnly = table.rows.every(row=>
      (row.some(value=>value==='합계' || value==='TOTAL') || !normalize(row[kind])) &&
      !itemColumns.some(column=>/^[A-Z0-9][A-Z0-9 ._]*-[A-Z0-9 ._/-]+$/i.test(normalize(row[column]))) &&
      quantity(row[daily[0]])===0);
    if (placeholderOnly) return [];
    const labels = [...new Set(table.rows.map(row=>normalize(row[kind])).filter(Boolean))].slice(0,6);
    throw new Error(workCenter+' 생산계획 구분을 확인할 수 없습니다. '+(labels.join(' / ') || '구분 없음'));
  }
  if (records.length && (totals.length!==1 ||
      Math.abs(records.reduce((sum,row)=>sum+row.quantity,0)-totals[0])>0.005)) {
    throw new Error('ERP 생산계획 상세 수량과 선택일 합계가 일치하지 않습니다. '+workCenter);
  }
  return records;
}

export async function collectRegisteredProduction(page,day) {
  const def = definitions.make;
  const frame = await program(page,def);
  await frame.locator(def.factory).selectOption({label:erpScope().factory},{timeout});
  await frame.locator('#txtProdDate_dat').fill(day,{timeout});
  await frame.locator('#txtProdDate_dat').press('Tab',{timeout});
  await selectProductionDepartment(page,frame);
  const left = frame.locator('#SS1_c');
  const right = frame.locator('#SS2_c');
  await frame.getByRole('button',{name:'조회',exact:true}).click({timeout});
  const until = Date.now()+timeout;
  let centers;
  do {
    const sheet = await left.evaluate(gridSnapshot,{},{timeout});
    centers = sheet?.rows.map(row=>row.find(value=>/^\w+\s*:/.test(value))).filter(Boolean) ?? [];
    if (centers.length) break;
    await new Promise(resolve=>setTimeout(resolve,200));
  } while (Date.now()<until);
  if (!centers.length || new Set(centers).size!==centers.length) throw new Error('생산계획 워크센터 목록을 확인할 수 없습니다.');
  const records = [];
  for (const center of centers) {
    const before = await right.evaluate(gridSnapshot,{},{timeout});
    const point = await left.evaluate((host,target)=>{
      const api = host.ownerDocument.defaultView.GC?.Spread?.Sheets;
      const control = [host,...host.querySelectorAll('div,canvas')].map(el=>api?.findControl?.(el))
        .find(value=>value?.getActiveSheet);
      const sheet = control?.getActiveSheet();
      if (!sheet) return null;
      for (let row=0;row<sheet.getRowCount();row++) {
        for (let column=0;column<sheet.getColumnCount();column++) {
          if (sheet.getText(row,column)?.trim()!==target) continue;
          sheet.showCell?.(row,column,0,0);
          const rect = sheet.getCellRect(row,column);
          if (!rect || rect.height<=0 || rect.width<=0) return null;
          return {x:rect.x+Math.min(rect.width/2,35),y:rect.y+rect.height/2};
        }
      }
      return null;
    },center,{timeout});
    if (!point) throw new Error('생산계획 워크센터를 열 수 없습니다. '+center);
    const canvas = left.locator('canvas[id$="_cvp_vp"]');
    const end = Date.now()+timeout;
    let responseAt = 0;
    const watch = async response => {
      try {
        const request = response.request();
        if (!response.ok() || !['fetch','xhr'].includes(request.resourceType()) ||
            !new URL(request.frame().url()).pathname.endsWith('/'+def.id)) return;
        if (!await response.finished()) responseAt=Date.now();
      } catch {}
    };
    page.on('response',watch);
    try {
      await canvas.dblclick({position:point,timeout});
      for (;;) {
        const result = await right.evaluate(gridSnapshot,{},{timeout});
        if (result && ((result.rows.length && JSON.stringify(result)!==JSON.stringify(before)) ||
             (responseAt && Date.now()-responseAt>=650))) {
          records.push(...registeredProductionRows(result,day,center));
          break;
        }
        if (Date.now()>=end) throw new Error('생산계획 상세를 확인할 수 없습니다. '+center);
        await new Promise(resolve=>setTimeout(resolve,150));
      }
    } finally {
      page.off('response',watch);
    }
  }
  if ((await frame.locator(def.factory).locator('option:checked').textContent({timeout})).trim()!==erpScope().factory ||
      await frame.locator('#txtDeptName_txt').inputValue({timeout})!==erpScope().department ||
      await frame.locator('#txtProdDate_dat').inputValue({timeout})!==day) throw new Error('생산계획 조회 조건이 일치하지 않습니다.');
  return records;
}

export async function collectMetrics(page,day,production,onResult,{planningDay,applyVerifiedOpening,plannedCenters}={}) {
  try {
    await onResult('defects',day,await collectDefects(page,day,production));
  } catch (error) {
    await onResult('defects',day,null,error.message.split('\n')[0]);
  }
  try {
    await onResult('productivity',day,await collectProductivity(page,day));
  } catch (error) {
    await onResult('productivity',day,null,error.message.split('\n')[0]);
  }
  let result, targetPlan, targetPlanError, planningRows;
  const productNames = new Map(production.map(row=>[row.code,row.name]));
  try {
    const centers = await inspectReport(page,definitions.centers,{},{existingRows:true});
    const routes = await inspectReport(page,definitions.routes,{});
    const assignments = teamProductCenters(centers,routes,day);
    if (planningDay) {
      const code = requireColumn(routes,'제품번호');
      const name = requireColumn(routes,'제품명');
      for (const row of routes.rows) if (row[code] && row[name]) productNames.set(row[code],row[name]);
    }
    const products = new Set(assignments.keys());
    for (const row of production) products.add(row.code);
    const plan = await inspectReport(page,definitions.plan,{
      dates:[['#txtPlanDate_dat',day]],blank:['#fltWHName_txt','#fltCustName_txt']
    });
    result = calculatedBalance(production,planRows(plan,products,day),assignments);
    if (planningDay) {
      try {
        targetPlan = calculatedBalance([],planRows(plan,products,planningDay),assignments).planned;
      } catch(error) {
        targetPlanError = error.message.split('\n')[0];
      }
    }
  } catch(error) {
    const message = error.message.split('\n')[0];
    await onResult('shipping',day,null,message);
    await onResult('inventory',day,null,message);
    targetPlanError = message;
  }
  let priorStockError;
  if (result) {
    await onResult('shipping',day,result.planned);
    const missing = new Set(result.quantities.filter(row=>row.openingStock===null).map(row=>row.code));
    if (missing.size) {
      try {
        const priorDay = new Date(Date.parse(day)-86400000).toISOString().slice(0,10);
        result.quantities = fillOpeningFromStock(result.quantities,await lookupPlantStock(page,priorDay,missing));
      } catch(error) {
        priorStockError = '창고별 전일재고 보완 실패. '+error.message.split('\n')[0];
      }
    }
    await onResult('inventory',day,result.quantities,null,priorStockError);
  }
  if (planningDay) {
    try {
      const plannedProduction = (await collectRegisteredProduction(page,planningDay)).map(row=>({
        ...row,name:productNames.get(row.code) || row.code
      }));
      await onResult('registeredProduction',planningDay,plannedProduction);
      const balances = result?.quantities ?? [];
      const verified = applyVerifiedOpening ? applyVerifiedOpening(balances) : balances;
      planningRows = nextDayRequirements(verified,targetPlan ?? [],day,plannedProduction);
      if (targetPlanError) await onResult('planning',planningDay,null,targetPlanError);
      else await onResult('planning',planningDay,planningRows,null,priorStockError);
      try {
        await onResult('stockTargets',planningDay,await collectStockTargets(page,planningDay,
          new Set([...plannedProduction,...verified,...(targetPlan ?? [])].map(row=>row.code))));
      } catch(error) {
        await onResult('stockTargets',planningDay,null,error.message.split('\n')[0]);
      }
    } catch(error) {
      await onResult('planning',planningDay,null,error.message.split('\n')[0]);
    }
  }
  const labels = [...production.map(row=>row.workCenter),...(plannedCenters?.(day) ?? [])].filter(Boolean);
  const centers = [...new Map(labels.map(label=>[centerCode(label),label])).values()];
  if (centers.length) {
    const {rows,failures,checked} = await collectDowntime(page,day,centers);
    if (failures.length===centers.length) await onResult('downtime',day,null,failures[0]);
    else await onResult('downtime',day,[...rows,...checked.map(workCenter=>({workCenter,coverage:true}))],
      null,failures.length ? '일부 워크센터 조회 미확인 ('+failures.length+'곳)' : '');
  }
  if (planningRows) {
    let rows;
    try {
      rows = await collectComponentStock(page,planningDay,planningRows);
      await onResult('componentStock',planningDay,rows);
    } catch (error) {
      await onResult('componentStock',planningDay,null,error.message.split('\n')[0]);
    }
    if (rows) {
      try {
        await onResult('supplierStock',planningDay,await collectSupplierStock(page,planningDay,rows));
      } catch (error) {
        await onResult('supplierStock',planningDay,null,error.message.split('\n')[0]);
      }
    }
  }
}
