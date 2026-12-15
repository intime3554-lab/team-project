const text = value => String(value ?? '').trim();
const modelCode = /^(KA4|MQ4|TAM|JA|SG2|TK1|BD|QD|UM|QL|DL3|NQ5|CN7|NX4|GL3|K4|PS|YP|YD|OS|SP2|SU2|ON|US4|NE|CV|MV|OV|SV|EV3|EV4|EV5|EV6|EV9)(?=\s|[(/_-]|$)/i;
const unknown = '차종 미분류';

function model(name) {
  return modelCode.exec(text(name))?.[1].toUpperCase();
}

export function planRows(table, products, date) {
  const column = predicate => {
    const matches = table.columns.flatMap((col,i)=>predicate(col.label)?[i]:[]);
    if (matches.length !== 1) throw new Error('납품계획 품목·구분 또는 대상일 열을 확인할 수 없습니다.');
    return matches[0];
  };
  const item = column(label=>label==='품목번호');
  const title = column(label=>label==='품목명');
  const owner = column(label=>label==='구분');
  const warehouse = column(label=>label==='창고명');
  const opening = column(label=>label==='전일재고');
  const day = column(label=>/^\d{1,2}$/.test(label) && Number(label)===Number(date.slice(-2)));
  let code = '', name = '', location = '';
  let localRows = 0;
  const used = new Set();
  const result = [];
  for (const row of table.rows) {
    code = text(row[item]) || code;
    name = text(row[title]) || name;
    location = text(row[warehouse]) || location;
    if (text(row[owner]) !== '우신') continue;
    localRows++;
    if (!code || !location || !name) throw new Error('우신 납품계획 행의 품번 또는 창고를 확인할 수 없습니다.');
    if (!products.has(code)) continue;
    const value = text(row[day]).replaceAll(',','');
    if (value && !/^-?\d+(?:\.\d+)?$/.test(value)) throw new Error('납품계획 날짜 열에서 숫자가 아닌 값이 발견됐습니다.');
    const amount = value ? Number(value) : 0;
    if (!Number.isFinite(amount) || Math.abs(amount)>Number.MAX_SAFE_INTEGER) throw new Error('납품계획 수량 범위 초과');
    const key = JSON.stringify([code,location]);
    if (used.has(key)) throw new Error('같은 품번·창고에 우신 납품계획 행이 중복됩니다.');
    used.add(key);
    const openingText = text(row[opening]).replaceAll(',','');
    if (openingText && !/^-?\d+(?:\.\d+)?$/.test(openingText)) throw new Error('전일재고 열에서 숫자가 아닌 값이 발견됐습니다.');
    const openingStock = openingText ? Number(openingText) : null;
    if (openingStock !== null && (!Number.isFinite(openingStock) || Math.abs(openingStock)>Number.MAX_SAFE_INTEGER)) {
      throw new Error('전일재고 수량 범위 초과');
    }
    result.push({code,name,unit:'EA',model:model(name)??unknown,quantity:amount,openingStock});
  }
  if (!localRows) throw new Error('납품계획에서 우신 구분 행을 찾을 수 없습니다.');
  return result;
}

export function calculatedBalance(production, planned, assignments = new Map()) {
  const centers = new Map([...assignments].map(([code,values])=>[code,new Map(values)]));
  for (const row of production) {
    const label = text(row.workCenter);
    const code = label.split(':')[0].trim();
    if (!code) continue;
    if (!centers.has(row.code)) centers.set(row.code,new Map());
    if (!centers.get(row.code).has(code)) centers.get(row.code).set(code,label);
  }
  const assigned = code => [...(centers.get(code)?.values() ?? [])].sort((a,b)=>a.localeCompare(b,'ko'));
  const candidates = new Map();
  for (const row of [...production,...planned]) {
    const value = row.model && row.model!==unknown ? row.model : model(row.name);
    if (!value) continue;
    if (!candidates.has(row.code)) candidates.set(row.code,new Set());
    candidates.get(row.code).add(value);
  }
  function group(row) {
    const known = candidates.get(row.code);
    const vehicle = known?.size===1 ? [...known][0] : model(row.name)??row.model??unknown;
    const workCenters = assigned(row.code);
    return {...row,model:vehicle,unit:row.unit,...(workCenters.length ? {workCenters} : {})};
  }
  const normalizedPlan = planned.map(group);
  const result = new Map();
  function add(row, field) {
    const key = JSON.stringify([row.code,row.unit]);
    if (!result.has(key)) result.set(key,{
      model:row.model,code:row.code,name:row.name,unit:row.unit,...(row.workCenters ? {workCenters:row.workCenters} : {}),production:0,delivery:0,openingStock:0,openingComplete:true,planRows:0
    });
    const total = result.get(key);
    if (row.model !== total.model && row.model !== unknown) total.model = total.model === unknown ? row.model : '복수 차종';
    total[field] += row.quantity;
    if (field === 'delivery') {
      total.planRows++;
      if (Number.isFinite(row.openingStock)) total.openingStock += row.openingStock;
      else total.openingComplete = false;
    }
  }
  production.map(group).forEach(row=>add(row,'production'));
  normalizedPlan.forEach(row=>add(row,'delivery'));
  const quantities = [...result.values()].map(({openingComplete,planRows,...row})=>{
    const openingStock = openingComplete && planRows ? row.openingStock : null;
    return {...row,openingStock,openingSource:openingStock === null ? null : '납품계획수정',quantity:openingStock === null ? null : openingStock+row.production-row.delivery};
  });
  return {planned:normalizedPlan,quantities};
}



export function fillOpeningFromStock(balances,stock) {
  const indexed = new Map();
  for (const row of stock) {
    const key = JSON.stringify([row.code,row.unit]);
    if (indexed.has(key)) throw new Error('창고별 재고조회에서 동일 품번·단위가 중복됩니다.');
    indexed.set(key,row.quantity);
  }
  return balances.map(row=>{
    if (row.openingStock !== null) return row;
    const openingStock = indexed.get(JSON.stringify([row.code,row.unit]));
    if (!Number.isFinite(openingStock)) return row;
    return {...row,openingStock,openingSource:'창고별 재고조회',quantity:openingStock+row.production-row.delivery};
  });
}

export function nextDayRequirements(balances, targetPlan, priorDay, plannedProduction = []) {
  const byItem = new Map();
  for (const row of balances) {
    byItem.set(JSON.stringify([row.code,row.unit]),{
      ...row,priorDay,targetDelivery:0,targetProduction:0
    });
  }
  for (const row of targetPlan) {
    const key = JSON.stringify([row.code,row.unit]);
    if (!byItem.has(key)) {
      byItem.set(key,{...row,priorDay,openingStock:null,production:0,delivery:0,targetDelivery:0,targetProduction:0});
    }
    byItem.get(key).targetDelivery += row.quantity;
  }
  const openings = new Map();
  for (const row of plannedProduction) {
    const key = JSON.stringify([row.code,row.unit]);
    if (!byItem.has(key) && row.quantity>0) {
      byItem.set(key,{code:row.code,name:row.name||row.code,model:model(row.name)??unknown,unit:row.unit,
        workCenters:[],priorDay,openingStock:null,production:0,delivery:0,targetDelivery:0,targetProduction:0});
    }
    const lookup = byItem.get(key);
    if (lookup) {
      if (Number.isFinite(row.openingStock)) {
        if (!openings.has(key)) openings.set(key,new Set());
        openings.get(key).add(row.openingStock);
      }
      lookup.targetProduction += row.quantity;
      if (row.workCenter) {
        lookup.workCenters = [...new Set([...(lookup.workCenters??[]),row.workCenter])];
      }
    }
  }
  return [...byItem.values()].map(row=>{
    const candidates = openings.get(JSON.stringify([row.code,row.unit]));
    const openingStock = candidates?.size===1 ? [...candidates][0] : null;
    return {...row,openingStock,openingSource:openingStock===null ? null : '일자별생산계획등록 사내재고',
      quantity:openingStock===null ? null : openingStock+row.targetProduction-row.targetDelivery};
  });
}
