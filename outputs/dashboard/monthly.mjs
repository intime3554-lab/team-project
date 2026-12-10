import { DatabaseSync } from 'node:sqlite';
import { isCalendarDay, workCenterCode, aggregate } from './store.mjs';

export class RefreshHistory {
  constructor(path) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS runs (
        id TEXT PRIMARY KEY, day TEXT NOT NULL, started TEXT NOT NULL,
        finished TEXT, status TEXT NOT NULL, message TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS runs_day ON runs(day, started);
      CREATE TABLE IF NOT EXISTS results (
        id INTEGER PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id),
        metric TEXT NOT NULL, day TEXT NOT NULL, status TEXT NOT NULL,
        message TEXT NOT NULL, payload TEXT
      );
      CREATE INDEX IF NOT EXISTS results_run ON results(run_id);
    `);
  }
  start(id, day) {
    this.db.prepare("INSERT INTO runs VALUES (?,?,?,NULL,'running','')").run(id,day,new Date().toISOString());
  }
  result(id, metric, day, rows, error, note) {
    this.db.prepare('INSERT INTO results(run_id,metric,day,status,message,payload) VALUES (?,?,?,?,?,?)')
      .run(id,metric,day,error ? 'error' : note ? 'partial' : 'ok',error ?? note ?? '',
        rows == null ? null : JSON.stringify(rows));
  }
  finish(id, status, message = '') {
    this.db.prepare('UPDATE runs SET status=?,message=?,finished=? WHERE id=?')
      .run(status,message,new Date().toISOString(),id);
  }
  runs(from, to, includeResults = false) {
    const runs = this.db.prepare('SELECT * FROM runs WHERE day BETWEEN ? AND ? ORDER BY started DESC').all(from,to);
    if (!includeResults) return runs;
    const results = this.db.prepare('SELECT metric,day,status,message,payload FROM results WHERE run_id=? ORDER BY id');
    return runs.map(run=>({...run,results:results.all(run.id).map(({payload,...result})=>({
      ...result,rows:payload === null ? null : JSON.parse(payload)
    }))}));
  }
}

export function monthRange(month) {
  const from = month+'-01';
  if (!isCalendarDay(from) || month < '1900-01' || month > '9999-11') return null;
  const next = new Date(from+'T00:00:00Z');
  next.setUTCMonth(next.getUTCMonth()+1,0);
  return {from,to:next.toISOString().slice(0,10)};
}

export const dailyColumns = [
  ['day','기준일'],['unit','단위'],['production','생산실적'],['shipping','납품계획'],
  ['openingStock','아침 사내재고'],['targetProduction','생산계획'],['targetDelivery','계획일 납품량'],
  ['projectedStock','예상재고'],['shortage','부족수량'],['defects','불량수량']
];

export function monthlyDaily(reports) {
  const grouped = new Map();
  const add = (row, field, value) => {
    if (!Number.isFinite(value)) return;
    const key = JSON.stringify([row.day,row.unit]);
    if (!grouped.has(key)) grouped.set(key,{day:row.day,unit:row.unit});
    const sum = grouped.get(key);
    sum[field] = (sum[field] ?? 0)+value;
  };
  for (const key of ['production','shipping','defects']) {
    for (const row of reports[key].rows) add(row,key,row.quantity);
  }
  for (const row of reports.planning.rows) {
    for (const field of ['openingStock','targetProduction','targetDelivery']) add(row,field,row[field]);
    add(row,'projectedStock',row.quantity);
    if (Number.isFinite(row.quantity)) add(row,'shortage',Math.max(0,-row.quantity));
  }
  const plannedStock = new Set([...grouped].filter(([,row])=>row.openingStock!==undefined).map(([key])=>key));
  for (const row of reports.stockHistory.rows) {
    if (!plannedStock.has(JSON.stringify([row.day,row.unit]))) add(row,'openingStock',row.quantity);
  }
  return [...grouped.values()].sort((a,b)=>a.day.localeCompare(b.day)||a.unit.localeCompare(b.unit));
}

export function toCsv(headers, rows) {
  const cell = value => {
    let text = value == null ? '' : Array.isArray(value) ? value.join(' / ') : String(value);
    if (typeof value !== 'number' && /^[\s]*[=+\-@\t\r]/.test(text)) text = "'"+text;
    return '"'+text.replaceAll('"','""')+'"';
  };
  return '\uFEFF'+[headers,...rows].map(row=>row.map(cell).join(',')).join('\r\n')+'\r\n';
}

export function monthlyAnalysis(reports, center = '') {
  const sources = ['productivity','downtime','defects'];
  const centers = new Map();
  for (const metric of sources) for (const row of reports[metric].rows) {
    if (row.workCenter) centers.set(workCenterCode(row.workCenter),row.workCenter);
  }
  const select = metric => reports[metric].rows.filter(row=>!center || workCenterCode(row.workCenter ?? '')===center);
  const productivity = select('productivity');
  const downtime = select('downtime');
  const defects = select('defects');
  const defectsWithContent = defects.map(row=>{
    const type = (row.type ?? '').trim();
    const reason = (row.reason ?? '').trim();
    const prefix = type+' · ';
    const content = type && reason.startsWith(prefix) ? reason.slice(prefix.length).trim() : reason;
    return {...row,content:content || type || 'ERP 불량 내용 미등록'};
  });
  const grouped = (rows, key, byCenter = false) => {
    const totals = new Map();
    for (const row of rows) {
      const name = row[key] || '미분류';
      const workCenter = byCenter ? row.workCenter?.trim() || 'ERP 워크센터 미등록' : undefined;
      const group = JSON.stringify([name,row.unit,workCenter]);
      const entry = totals.get(group) ?? {name,unit:row.unit,quantity:0,...(byCenter ? {workCenter} : {})};
      if (!Number.isFinite(row.quantity)) continue;
      entry.quantity += row.quantity;
      totals.set(group,entry);
    }
    return [...totals.values()].sort((a,b)=>b.quantity-a.quantity || a.name.localeCompare(b.name,'ko'));
  };
  const downtimeRecords = downtime.filter(row=>!row.coverage && Number.isFinite(row.quantity));
  const dailyTotals = new Map();
  const centerTotals = new Map();
  for (const row of [...downtimeRecords,...downtime.filter(row=>row.coverage)]) {
    const code = workCenterCode(row.workCenter ?? '');
    if (!centerTotals.has(code)) centerTotals.set(code,new Map());
    const centerDays = centerTotals.get(code);
    const minutes = row.coverage ? 0 : row.quantity;
    dailyTotals.set(row.day,(dailyTotals.get(row.day) ?? 0)+minutes);
    centerDays.set(row.day,(centerDays.get(row.day) ?? 0)+minutes);
  }
  const dailyRows = totals=>[...totals].sort(([a],[b])=>a.localeCompare(b))
    .map(([day,quantity])=>({day,quantity,unit:'분'}));
  const downtimeDaily = dailyRows(dailyTotals);
  const downtimeByCenter = [...centerTotals].map(([code,days])=>({
    workCenter:centers.get(code) ?? 'ERP 워크센터 미등록',
    rows:dailyRows(days),
    total:[...days.values()].reduce((sum,quantity)=>sum+quantity,0)
  })).sort((a,b)=>a.workCenter.localeCompare(b.workCenter,'ko'));
  const downtimeTotal = downtimeDaily.length ? downtimeDaily.reduce((sum,row)=>sum+row.quantity,0) : null;
  const recordsByType = new Map();
  for (const {code,day,unit,quantity,memo} of downtimeRecords) {
    const key = JSON.stringify([code || '미분류',unit]);
    if (!recordsByType.has(key)) recordsByType.set(key,[]);
    recordsByType.get(key).push({day,quantity,memo:memo?.trim() || ''});
  }
  const downtimeTypes = grouped(downtimeRecords,'code').map(type=>({
    ...type,
    records:recordsByType.get(JSON.stringify([type.name,type.unit])).sort((a,b)=>a.day.localeCompare(b.day))
  }));
  const equipmentRepairs = downtimeRecords.filter(row=>[row.code,row.name]
    .some(value=>/설비\s*고장\s*수리/.test(value ?? '')))
    .map(({day,workCenter,quantity,memo})=>({day,workCenter,quantity,memo:memo?.trim() || ''}))
    .sort((a,b)=>a.day.localeCompare(b.day) || (a.workCenter ?? '').localeCompare(b.workCenter ?? ''));
  return {
    center, centers:[...centers].sort(([a],[b])=>a.localeCompare(b)),
    productivity, downtimeDaily, downtimeByCenter, downtimeTypes, equipmentRepairs,
    downtimeTotal, registeredTotal:downtimeTotal,
    defectTypes:grouped(defects,'type'), defectContents:grouped(defectsWithContent,'content',true), defectTotals:aggregate(defects),
    defectRecords:defectsWithContent.map(({day,workCenter,code,name,type,content,quantity,unit})=>
      ({day,workCenter,code,name,type,content,quantity,unit})),
    defectDays:center ? new Set(defects.map(row=>row.day)).size : reports.defects.days.length,
  };
}
