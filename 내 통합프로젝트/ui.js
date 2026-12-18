import {teams,defaultTeam,findTeam,teamLabel,productionUnits,scopedDefects} from '/team-scope.mjs';
import {arrivalGuide} from '/arrival-guide.mjs';

const activeTeam = findTeam(new URLSearchParams(location.search).get('team')) ?? defaultTeam;
function scopedPath(path) {
  const url = new URL(path,location.origin);
  if (activeTeam!==defaultTeam) url.searchParams.set('team',activeTeam.id);
  return url.pathname+url.search;
}
const teamFetch = (path,options)=>fetch(scopedPath(path),options);

const byId = id => document.getElementById(id);
const fmt = new Intl.NumberFormat('ko-KR',{maximumFractionDigits:10});
const dateTime = new Intl.DateTimeFormat('ko-KR',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Seoul'});
let activeAction = null;
let seq = 0;
let actionMessage = '';
const node = (tag,value,css) => {
  const el = document.createElement(tag);
  el.textContent = value;
  if (css) el.className = css;
  return el;
};

function previousCalendarDay(day) {
  return new Date(Date.parse(day)-86400000).toISOString().slice(0,10);
}

function renderDayContext(day,priorDay) {
  const context = byId('day-context');
  context.hidden = !day;
  if (!day) return;
  for (const [id,date] of [['previous-day-label',priorDay ?? previousCalendarDay(day)],['planning-day-label',day]]) {
    const label = byId(id);
    label.dateTime = date;
    label.textContent = date;
  }
}

function renderColumnDate(id,title,dates) {
  const heading = byId(id);
  heading.textContent = title;
  if (!dates?.length) return;
  const first = dates[0];
  const last = dates.at(-1);
  const label = first===last ? node('time',first,'column-date') :
    node('span',first+' ~ '+last,'column-date');
  if (first===last) label.dateTime = first;
  heading.prepend(label);
}

function formatCardUnit(value) {
  const text=value.textContent;
  if(!value.classList.contains('multiple-units') && text.endsWith(' EA')) {
    value.replaceChildren(text.slice(0,-3)+' ',node('small','EA'));
  }
}

async function load({background=false} = {}) {
  const generation = ++seq;
  try {
    const params = new URLSearchParams(Object.fromEntries(['item','metric','center'].map(id => [id,byId(id).value])));
    const planParams = new URLSearchParams(params);
    planParams.set('metric','planning');
    for (const id of ['from','to']) planParams.set(id,byId(id).value);
    const query = async search=>{
      const response = await teamFetch('/api/report?'+search);
      const data = await response.json();
      if (!response.ok) throw new Error(data.message);
      return data;
    };
    const stock = query(planParams).catch(error=>({error:error.message}));
    const chosenDay = byId('erp-day').value;
    const detailReport = async day=>{
      const detailParams = new URLSearchParams(params);
      detailParams.set('from',day);
      detailParams.set('to',day);
      return query(detailParams);
    };
    const [stockReport,data] = await Promise.all([
      stock,
      chosenDay ? detailReport(chosenDay) : stock.then(r=>r.defaultRefreshDay ?
        detailReport(r.defaultRefreshDay) : query(params).then(defaults=>detailReport(defaults.defaultRefreshDay)))
    ]);
    // Older running servers return raw units until the next server restart.
    const productionSummary = data.summaries.production;
    const productionDay = productionSummary.latest?.day;
    if (activeTeam.id==='dangjin-4' && productionDay &&
        Object.hasOwn(productionSummary.totals,'단위 미표시')) {
      const search = new URLSearchParams(params);
      search.set('metric','production');
      search.set('from',productionDay);
      search.set('to',productionDay);
      const detail = data.metric==='production' ? data : await query(search).catch(()=>null);
      if (detail) {
        let evidence = detail.rows;
        if (params.get('center') || params.get('item')) {
          search.delete('center');
          search.delete('item');
          evidence = await query(search).then(report=>report.rows).catch(()=>[]);
        }
        const corrected = productionUnits(activeTeam.id,productionDay,evidence);
        const codes = new Set(corrected.filter(row=>row.unitInferred).map(row=>row.code));
        const totals = productionSummary.totals;
        detail.rows = detail.rows.map(row=>{
          if (row.day!==productionDay || !codes.has(row.code) || row.unit!=='단위 미표시') return row;
          totals['단위 미표시'] -= row.quantity;
          totals.EA = (totals.EA ?? 0) + row.quantity;
          return {...row,unit:'EA',unitInferred:true};
        });
        if (codes.size && !totals['단위 미표시']) delete totals['단위 미표시'];
      }
    }
    if (generation !== seq || (background && byId('attainment-dialog').open)) return;
    byId('erp-day').value ||= data.defaultRefreshDay;
    const selectedDay = byId('erp-day').value;
    if (!byId('component-stock-dialog').open) void loadComponentStock(selectedDay);
    byId('product-basis').dateTime = selectedDay;
    byId('product-basis').textContent = selectedDay;
    renderDayContext(selectedDay,data.from===selectedDay ? data.priorDay : undefined);
    void loadAttainment(selectedDay,params,data.metric==='planning' ? data : stockReport,generation,background);
    byId('from').value ||= stockReport.from ?? '';
    byId('to').value ||= stockReport.to ?? '';
    void loadInlineOverviews(selectedDay,latestOverviewStamp(data));
    const {latest,attempt,rows,daily} = data;
    const center = byId('center');
    const selected = params.get('center');
    const selectedLabel = center.selectedOptions[0]?.textContent;
    const choices = new Map([...(stockReport.workCenters ?? []),...(data.workCenters ?? [])]);
    if (selected && !choices.has(selected)) choices.set(selected,selectedLabel || selected);
    center.replaceChildren(new Option('전체',''),...[...choices].map(([code,label])=>new Option(label,code)));
    center.value = selected || '';
    byId('center-note').hidden = data.metric === 'production';
    byId('status').textContent = activeAction === 'refresh' ? '갱신 중' : attempt?.status === 'error' ? '갱신 실패' :
      attempt?.status === 'running' ? '갱신 중' : latest ? '갱신 완료' : '데이터 소스 미연결';
    byId('status').parentElement.dataset.error = activeAction !== 'refresh' && attempt?.status === 'error';
    byId('stamp').title = '매일 오전 10시 KST · 마지막 성공 ' +
      (latest ? dateTime.format(new Date(latest.updated)) : '—');
    byId('stamp').textContent = latest ? new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(latest.updated)) : '—';
    byId('message').textContent = actionMessage || attempt?.message || '';
    for (const key of ['production','shipping','planning']) {
      const summary = data.summaries[key];
      const amounts = Object.entries(summary.totals);
      const value = byId(key);
      value.classList.toggle('multiple-units',amounts.length>1);
      if (amounts.length>1) {
        value.replaceChildren(...amounts.map(([unit,n])=>node('span',fmt.format(n)+' '+unit)));
      } else {
        value.textContent = amounts.length ? fmt.format(amounts[0][1])+' '+amounts[0][0] :
          summary.latest ? '조회 결과 없음' : summary.attempt?.status === 'error' ? '갱신 실패' : '수집 대기';
      }
      formatCardUnit(value);
      const subtitle = key === 'production' ? 'basis' : key + '-basis';
      const label = {production:'실적 기준일',shipping:'ERP 납품계획수정 · 우신',planning:'계획일 아침 사내재고 + 생산계획 − 납품계획'}[key];
      byId(subtitle).textContent = label + ' ' + (summary.latest?.day ?? '—') +
        (summary.uncalculated ? (key==='planning' ? ' · ERP 사내재고 미확인 ' : ' · 전일재고 미확인 ')+summary.uncalculated+'건 제외' : '') +
        (summary.recovered ? ' · 창고 실재고로 '+summary.recovered+'건 보완' : '') +
        (summary.attempt?.message ? ' · '+summary.attempt.message : '');
    }
    const planning = data.metric === 'planning';
    const calculated = planning || data.metric === 'inventory';
    byId('target-col').hidden = byId('make-col').hidden = !planning;
    byId('stock-shortage-col').hidden = !planning;
    const detailDates = rows.length ? rows.map(row=>row.day).sort() : [data.from,data.to];
    const priorDates = rows.length
      ? rows.map(row=>row.priorDay ?? previousCalendarDay(row.day)).sort()
      : [data.priorDay ?? previousCalendarDay(data.from),data.priorDay ?? previousCalendarDay(data.to)];
    byId('detail-scroll').classList.toggle('single-plan',planning &&
      detailDates[0]===detailDates.at(-1) && priorDates[0]===priorDates.at(-1) &&
      detailDates[0]===selectedDay && priorDates[0]===byId('previous-day-label').dateTime);
    renderColumnDate('opening-col',planning ? '사내재고' : '전일재고',planning ? detailDates : priorDates);
    renderColumnDate('production-col',planning ? '전일 생산실적' : '생산수량',planning ? priorDates : detailDates);
    renderColumnDate('delivery-col',planning ? '전일 납품계획' : '납품계획 수량',planning ? priorDates : detailDates);
    renderColumnDate('make-col','계획일 생산계획',detailDates);
    renderColumnDate('target-col','계획일 납품량',detailDates);
    byId('opening-col').hidden = byId('production-col').hidden = byId('delivery-col').hidden = byId('shortage-col').hidden = !calculated;
    byId('quantity-col').hidden = data.metric==='inventory';
    renderColumnDate('quantity-col',planning ? '계획 반영 재고' : data.metric === 'shipping' ? '납품계획 수량' : '생산수량',detailDates);
    renderColumnDate('stock-shortage-col','현재 부족',detailDates);
    renderColumnDate('shortage-col',planning ? '계획 후 부족' : '부족수량',detailDates);
    const grouped = new Map();
    for (const row of rows) {
      const key = JSON.stringify([row.day,data.metric === 'production' ? row.workCenter : null,row.code,row.unit]);
      const group = grouped.get(key);
      if (group) {
        if (row.model && group.model && row.model !== group.model) group.model = '복수 차종';
        group.model ||= row.model;
        group.quantity = group.quantity === null || row.quantity === null ? null : group.quantity+row.quantity;
        if (calculated) {
          group.openingStock = group.openingStock === null || row.openingStock === null ? null : group.openingStock+row.openingStock;
          group.production += row.production;
          group.delivery += row.delivery;
        }
        if (planning) {
          group.targetProduction = Number.isFinite(group.targetProduction) && Number.isFinite(row.targetProduction) ? group.targetProduction+row.targetProduction : null;
          group.targetDelivery = Number.isFinite(group.targetDelivery) && Number.isFinite(row.targetDelivery) ? group.targetDelivery+row.targetDelivery : null;
        }
      }
      else grouped.set(key,{...row});
    }
    const table = byId('rows');
    const shortage = planning ? row=>row.stockShortage : row=>Math.max(0,-row.quantity);
    const detailed = [...grouped.values()];
    if (planning) for (const row of detailed) {
      const gap = Number.isFinite(row.openingStock) && Number.isFinite(row.targetDelivery)
        ? row.targetDelivery-row.openingStock-(row.sharedStockAdjustment ?? 0) : null;
      row.stockShortage = gap===null ? null : Math.max(0,gap);
      row.postPlanShortage = gap===null || !Number.isFinite(row.targetProduction)
        ? null : Math.max(0,gap-row.targetProduction);
    }
    if (stockReport.error) {
      trendObservers.get(byId('trend'))?.disconnect();
      byId('trend').replaceChildren(node('p',stockReport.error,'empty'));
    } else {
      const liveStockDays = new Set(stockReport.daily.map(({day})=>day));
      const historicalStock = (stockReport.historicalStockRows ?? []).filter(row=>!liveStockDays.has(row.day));
      const centerStock = stockReport.centerStock ?? [];
      const centerDays = new Set(centerStock.map(row=>row.day));
      const dailyStock = stockReport.rows.filter(row=>!centerDays.has(row.day));
      renderStockTrend([...dailyStock,...historicalStock,...centerStock,...(stockReport.targetStock ?? [])],stockReport.from,stockReport.to,choices.get(selected));
    }
    const filter = byId('shortage-filter');
    const options = {
      all: ['전체',detailed],
      current: [planning ? '현재 부족' : '부족 품목',detailed.filter(row=>shortage(row)>0)]
    };
    const buttons = [...filter.querySelectorAll('button')];
    const previous = filter.dataset.metric===data.metric ? filter.dataset.mode : 'all';
    filter.dataset.metric = data.metric;
    filter.hidden = !calculated;
    for (const button of buttons) {
      const key = button.dataset.mode;
      button.textContent = options[key][0]+' '+fmt.format(options[key][1].length)+'건';
      button.onclick = ()=>{
        renderProducts(key);
        byId('detail-scroll').scrollTo(0,0);
      };
    }
    renderProducts(previous);
    function renderProducts(mode) {
      filter.dataset.mode = mode;
      for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.mode===mode));
      const visible = options[mode][1];
      const sections = new Map();
      for (const row of visible) {
        const assigned = row.workCenters ?? [];
        const label = row.workCenter || (assigned.length>1 ? '공유 품목' : assigned[0] || '워크센터 미분류');
        if (!sections.has(label)) sections.set(label,[]);
        sections.get(label).push(row);
      }
      const order = label => label==='워크센터 미분류' ? 2 : label==='공유 품목' ? 1 : 0;
      const sortedSections = [...sections].sort(([a],[b])=>order(a)-order(b) || a.localeCompare(b,'ko'));
      const columns = planning ? 13 : calculated ? 9 : 6;
      const rendered = [];
      for (const [label,section] of sortedSections) {
        const heading = node('tr','','work-center-group');
        const title = node('td','');
        title.colSpan = columns;
        const summary = node('div','','work-center-group-label');
        const name = node('span',label,'work-center-name');
        const parts = label.match(/^(\S+)\s+:\s+(.+)$/);
        if (parts) name.replaceChildren(node('b',parts[1]),parts[2]);
        summary.append(name);

        title.append(summary);
        heading.append(title);
        rendered.push(heading);
        const items = section.sort((a,b)=>b.day.localeCompare(a.day) ||
          (calculated ? Number(shortage(b)>0) - Number(shortage(a)>0) : 0) ||
          a.code.localeCompare(b.code,'ko'));
        for (const row of items) {
          const remaining = planning ? row.postPlanShortage : Number.isFinite(row.quantity) ? Math.max(0,-row.quantity) : null;
          const tr = node('tr','',calculated && remaining>0 ? 'shortage-row' : undefined);
          const workCenter = row.workCenter || (row.workCenters?.length ?
            row.workCenters.join(' · ') + (row.workCenters.length>1 ? ' (공유)' : '') : '미분류');
          for (const value of [row.day,row.model,row.code]) tr.append(node('td',value ?? '—'));
          const unitCell=node('td',row.unit);
          if (row.unitInferred) unitCell.title='같은 실적일·품번에서 확인한 EA로 보완';
          tr.append(node('td',workCenter,'center-cell'),unitCell);
          if (calculated) tr.append(
            node('td',row.openingStock === null ? '미확인' : fmt.format(row.openingStock) + (row.openingSource === '창고별 수불집계' ? ' (수불집계)' : row.openingSource === '창고별 재고조회' ? ' (창고)' : ''),planning ? 'number in-house-stock' : 'number'),
            node('td',fmt.format(row.production),'number'),node('td',fmt.format(row.delivery),'number')
          );
          if (planning && row.sharedStockAdjustment) {
            const incoming = row.sharedStockAdjustment>0;
            tr.querySelector('.in-house-stock').append(node('small',
              (incoming ? '153K30에서 +' : '153K31에 −')+fmt.format(Math.abs(row.sharedStockAdjustment))+' '+row.unit,
              'component-stock-breakdown'));
          }
          if (planning) tr.append(
            node('td',fmt.format(row.targetProduction),'number plan-production'),
            node('td',fmt.format(row.targetDelivery),'number plan-delivery'));
          if (data.metric!=='inventory') tr.append(node('td',row.quantity === null ? '계산 대기' : fmt.format(row.quantity),'number'));
          if (planning) tr.append(node('td',row.stockShortage===null ? '미확인' : fmt.format(row.stockShortage),
            'number stock-shortage-value'+(row.stockShortage>0 ? ' has-stock-shortage' : '')));
          if (calculated) tr.append(node('td',remaining===null && planning ? '미확인' :
            remaining>0 ? '부족 '+fmt.format(remaining) : planning ? '0' : '—','number shortage-value'));
          rendered.push(tr);
        }
        const selectedDay = byId('erp-day').value;
        const totalDay = items.some(row=>row.day===selectedDay) ? selectedDay : items[0].day;
        rendered.push(...columnTotalRows(items.filter(row=>row.day===totalDay),data.metric,label,totalDay!==selectedDay));
      }
      table.replaceChildren(...rendered);
      for (const cell of table.querySelectorAll('td.number')) {
        if (cell.textContent.trim()==='0') cell.classList.add('zero');
      }
      byId('totals-footer').replaceChildren(...(mode==='all' ? columnTotalRows(visible,data.metric) : []));
      if (!visible.length) {
        const tr = node('tr','');
        const td = node('td',!detailed.length && !daily.length ? '선택 기간에 수집된 데이터가 없습니다.' : mode!=='all' ? '선택 조건에 해당하는 부족 품목이 없습니다.' :
          '조회 결과 없음','empty');
        td.colSpan = columns;
        tr.append(td);
        table.append(tr);
      }
    }
  } catch (error) {
    if (generation !== seq) return;
    byId('status').textContent = '화면 조회 실패';
    byId('message').textContent = error.message;
  }
}

function rowsByDayAndUnit(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.day,row.unit]);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(row);
  }
  return [...groups.values()].sort(([a],[b])=>b.day.localeCompare(a.day) || a.unit.localeCompare(b.unit,'ko'));
}

const quantityNames = {
  production:[['quantity','생산실적']],
  shipping:[['quantity','납품계획']],
  inventory:[['openingStock','기초재고'],['production','생산실적'],['delivery','납품계획'],['shortage','부족수량']],
  planning:[['openingStock','사내재고'],['production','전일 생산실적'],['delivery','전일 납품계획'],
    ['targetProduction','생산계획'],['targetDelivery','납품계획'],['quantity','예상 재고'],
    ['stockShortage','사내재고 기준 부족'],['postPlanShortage','생산계획 반영 후 부족']]
};

const quantityNotes = {
  production:'ERP 작업실적조회에 등록된 '+activeTeam.department+' 생산수량을 더합니다.',
  delivery:'ERP 위탁납품계획수정의 해당 날짜 열에서 우신 행의 납품계획 수량을 더합니다.',
  openingStock:'실적일 기준 기초재고는 ERP 위탁납품계획수정의 우신 전일재고를 사용합니다. 미확인 품번은 같은 단위의 창고 실재고 확인분으로 보완합니다.',
  inHouse:'계획일 아침 시작재고로 사용하는 ERP 일자별생산계획등록의 사내재고입니다. 같은 품번의 동일 사내재고는 한 번만 반영합니다.',
  targetProduction:'ERP 일자별생산계획등록에서 계획일 날짜 열의 생산계획 행을 품번별로 합산합니다.',
  inventory:'기초재고에 생산실적을 더하고 실적일 납품계획을 뺍니다.',
  planning:'사내재고에 당일 생산계획을 더하고 당일 납품계획을 뺍니다.',
  shortage:'계산 결과가 음수인 품목의 부족분만 더합니다. 여유가 있는 다른 품목의 재고와 상쇄하지 않습니다.',
  stockShortage:'계획일 납품량에서 아침 사내재고와 공유 재고 조정분을 뺀 양수만 품번별로 더합니다.',
  postPlanShortage:'계획일 납품량에서 아침 사내재고와 생산계획을 뺀 양수만 품번별로 더합니다.'
};

function quantityNote(metric,field) {
  if (field === 'quantity') return quantityNotes[{production:'production',shipping:'delivery',inventory:'inventory',planning:'planning'}[metric]];
  if (field === 'openingStock' && metric === 'planning') return quantityNotes.inHouse;
  return quantityNotes[field === 'targetDelivery' ? 'delivery' : field];
}

function fieldTotal(items,field) {
  const known = items.filter(row=>Number.isFinite(row[field === 'shortage' ? 'quantity' : field]));
  const sum = known.reduce((total,row)=>total+(field === 'shortage' ? Math.max(0,-row.quantity) : row[field]),0);
  return {known:known.length,sum};
}

function showMetricDetails(title,scope,message) {
  byId('metric-dialog-title').textContent = title;
  byId('metric-dialog-scope').textContent = scope;
  byId('metric-dialog-text').textContent = message;
  byId('metric-dialog').showModal();
}

function columnTotalRows(rows,metric,workCenter,showDate = false) {
  const calculated = metric==='planning' || metric==='inventory';
  const fields = calculated ? [
    'openingStock','production','delivery',
    ...(metric==='planning' ? ['targetProduction','targetDelivery','quantity','stockShortage','postPlanShortage'] : ['shortage'])
  ] : ['quantity'];
  const names = new Map(quantityNames[metric]);
  const groups = rowsByDayAndUnit(rows);
  if (!groups.length) return [];
  return (workCenter ? [groups] : groups.map(items=>[items])).map(subtotals=>{
    const [{day,unit}] = subtotals[0];
    const tr = node('tr','','column-total');
    for (const value of [workCenter && !showDate ? '' : day,'',workCenter ? '합계수량' : '조회 합계','',
      subtotals.length===1 ? unit : '']) tr.append(node('td',value));
    for (const field of fields) {
      const red = field==='shortage' || field==='postPlanShortage';
      const orange = field==='stockShortage';
      const cell = node('td','',red ? 'number shortage-value' : orange ? 'number stock-shortage-value' : 'number');
      tr.append(cell);
      if (metric==='inventory' && field==='openingStock') continue;
      cell.dataset.metric = field;
      const title = names.get(field);
      for (const items of subtotals) {
        const [{day,unit}] = items;
        const {known,sum} = fieldTotal(items,field);
        if (red && sum>0) cell.classList.add('has-shortage');
        if (orange && sum>0) cell.classList.add('has-stock-shortage');
        const amount = known ? fmt.format(sum)+(known<items.length ? ' (확인분)' : '') : '미확인';
        const button = node('button',subtotals.length===1 ? amount : day+' · '+amount+' '+unit,
          red && sum>0 ? 'subtotal-metric subtotal-shortage' : 'subtotal-metric');
        button.type = 'button';
        button.setAttribute('aria-label',title+' '+button.textContent);
        button.addEventListener('click',()=>{
          showMetricDetails(title+' · '+amount+(known ? ' '+unit : ''),day+' · '+(workCenter || '전체 조회 범위'),
            quantityNote(metric,field)+(known<items.length ? ' 수량 미확인 '+(items.length-known)+'건은 합계에서 제외합니다.' : ''));
        });
        if (cell.childElementCount) cell.append(node('br',''));
        cell.append(button);
      }
    }
    return tr;
  });
}

async function loadAttainment(day,params,stockReport,generation,background) {
  const section = byId('attainment');
  const gaps = byId('production-gaps');
  const basis = byId('attainment-basis');
  if (!background) {
    basis.textContent = '조회 중';
    basis.title = '';
    basis.classList.remove('below-target');
    byId('defect-value').textContent = '조회 중';
    byId('defect-basis').textContent = '';
    byId('defect-records').replaceChildren(node('p','불량 내역 조회 중','empty'));
    gaps.replaceChildren();
    section.replaceChildren(node('p',day+' 달성률 조회 중','empty'));
  }
  try {
    const report = async (metric,from,to=from)=>{
      const query = new URLSearchParams(params);
      for (const [key,value] of [['from',from],['to',to],['metric',metric]]) query.set(key,value);
      const response = await teamFetch('/api/report?'+query);
      if (!response.ok) throw new Error('달성률을 조회할 수 없습니다.');
      return response.json();
    };
    const selectedPlan = day>=stockReport.from && day<=stockReport.to ? stockReport : await report('planning',day);
    const priorDay = selectedPlan.rows.find(row=>row.day===day)?.priorDay;
    const actualDay = priorDay ?? (await report('production','0001-01-01',previousCalendarDay(day)))
      .days.findLast(snapshot=>snapshot.count>0)?.day;
    if (generation!==seq) return;
    if (!actualDay) {
      byId('center-badges').hidden = true;
      basis.textContent = '실적 미수집';
      byId('defect-value').textContent = '미수집';
      byId('defect-records').replaceChildren(node('p','확인된 직전 실적일이 없습니다.','empty'));
      section.replaceChildren(node('p','확인된 직전 생산실적이 없습니다.','empty'));
      return;
    }
    basis.closest('article').querySelector('h2 span').textContent = actualDay===previousCalendarDay(day) ? '전일 생산계획 달성률' : '직전 생산계획 달성률';
    void loadCenterBadges(actualDay,generation);
    void loadDefects(actualDay,generation,background);
    void loadProductionGaps(actualDay,params,generation);
    const [plan,production,shipping] = await Promise.all([
      actualDay>=stockReport.from && actualDay<=stockReport.to ? stockReport : report('planning',actualDay),
      report('production',actualDay),report('shipping',actualDay)
    ]);
    if (generation!==seq) return;
    const title = node('time',actualDay,'stock-range');
    title.dateTime = actualDay;
    const cards = node('div','','attainment-cards');
    let basisText='—',basisTitle='실적 기준일 '+actualDay,basisBelow=false;
    const planned = plan.rows.filter(row=>row.day===actualDay);
    for (const [label,field,actual,actualLabel,planLabel] of [
      ['생산계획 달성률','targetProduction',production,'생산실적','생산계획'],
      ['납품계획 등록 달성률','targetDelivery',shipping,'등록 납품계획','계획일 납품량']
    ]) {
      const card = node('div','','attainment-card');
      card.append(node('h4',label));
      cards.append(card);
      const units = new Set([...planned.map(row=>row.unit),...Object.keys(actual.totals)]);
      if (field==='targetProduction' && units.size>1 && !units.has('EA')) basisText = '단위별 확인';
      if (!units.size) card.append(node('p','비교할 실적일 데이터가 없습니다.','empty'));
      for (const unit of units) {
        const {sum:target,known} = fieldTotal(planned.filter(row=>row.unit===unit),field);
        const amount = actual.days.some(snapshot=>snapshot.day===actualDay) ? actual.totals[unit] ?? 0 : null;
        const rate = target>0 && amount!==null ? amount/target*100 : null;
        const value = rate===null ? '—' : new Intl.NumberFormat('ko-KR',{maximumFractionDigits:1}).format(rate)+'%';
        const belowTarget = rate!==null && rate<100;
        if (field==='targetProduction' && (units.size===1 || unit==='EA')) {
          basisText=value;
          basisBelow=belowTarget;
          basisTitle+=' · '+unit;
        }
        const ring = node('div','',belowTarget ? 'attainment-ring below-target' : 'attainment-ring');
        ring.style.setProperty('--progress',Math.max(0,Math.min(100,rate??0))+'%');
        ring.setAttribute('role','img');
        ring.setAttribute('aria-label',rate===null ? label+' 계산 대기' : label+' '+value);
        ring.append(node('strong',value));
        card.append(ring);
        if (belowTarget) card.append(node('strong','미달성','detail-alert'));
        const format = n=>n===null ? '미수집' : fmt.format(n)+' '+unit;
        card.append(node('p',actualLabel+' '+format(amount)+' / '+planLabel+' '+format(known ? target : null)));
        if (rate===null) card.append(node('p',amount===null ? '실적일 비교 수량 미수집' :
          known ? '계획 수량 0' : '계획 수량 미수집','empty'));
      }
    }
    if (basis.textContent!==basisText) basis.textContent=basisText;
    if (basis.title!==basisTitle) basis.title=basisTitle;
    basis.classList.toggle('below-target',basisBelow);
    if (!section.firstElementChild?.isEqualNode(title) || !section.lastElementChild?.isEqualNode(cards)) {
      section.replaceChildren(title,cards);
    }
  } catch (error) {
    if (generation===seq && !background) {
      byId('center-badges').hidden = true;
      basis.textContent = '조회 실패';
      section.replaceChildren(node('p',error.message,'empty'));
    }
  }
}

async function loadCenterBadges(day,generation) {
  const section = byId('center-badges');
  if (section.dataset.day!==day) section.hidden = true;
  section.dataset.day = day;
  const query = new URLSearchParams({day});
  try {
    const responses = await Promise.all(['/api/production-gaps','/api/defects']
      .map(path=>teamFetch(path+'?'+query)));
    if (responses.some(response=>!response.ok)) throw new Error('워크센터 배지 조회 실패');
    const [production,rawDefects] = await Promise.all(responses.map(response=>response.json()));
    const defects = scopedDefects(rawDefects);
    if (generation!==seq) return;
    const snapshot = JSON.stringify([day,production.comparisons,production.downtime,defects.rows]);
    if (section.badgeSnapshot===snapshot && !section.hidden) return;
    const centers = new Map();
    function add(records,field) {
      for (const row of records) {
        const code = row.workCenter?.split(':')[0].trim();
        if (!code) continue;
        if (!centers.has(code)) centers.set(code,{label:row.workCenter,plan:[],defects:[],stops:[]});
        centers.get(code)[field].push(row);
      }
    }
    add(production.comparisons ?? [],'plan');
    add(defects.rows,'defects');
    add(production.downtime,'stops');

    const maxDefects = new Map();
    let maxStops = 0;
    for (const center of centers.values()) {
      center.defectTotals = new Map();
      for (const row of center.defects) {
        center.defectTotals.set(row.unit,(center.defectTotals.get(row.unit) ?? 0)+row.quantity);
      }
      for (const [unit,total] of center.defectTotals) {
        maxDefects.set(unit,Math.max(maxDefects.get(unit) ?? 0,total));
      }
      center.stopTotal = center.stops.reduce((sum,row)=>sum+(Number.isFinite(row.quantity) ? row.quantity : 0),0);
      maxStops = Math.max(maxStops,center.stopTotal);
    }

    const content = node('div','','center-badge-list');
    const pair=node('div','','brief-pair');
    const reports=node('div','','brief-reports');
    const achieved=node('div','','achievement-lines');
    achieved.id='achieved-lines';
    achieved.hidden=true;
    content.append(pair,reports,achieved);
    let count=0;
    function badge(kind,center,title,value,headers,rows,brief) {
      const details = node('details','','center-badge '+kind);
      const summary = node('summary','');
      const icon = node('span','','center-badge-icon');
      icon.setAttribute('aria-hidden','true');
      summary.append(icon,node('strong',title,'badge-title'),node('span',center,'badge-center'),
        node('strong',value,'badge-value'));
      const table = node('table','','badge-table');
      table.setAttribute('aria-label',center+' · '+title+' · '+day);
      const head = table.createTHead().insertRow();
      for (const label of headers) {
        const th = node('th',label);
        th.scope = 'col';
        head.append(th);
      }
      const body = table.createTBody();
      for (const cells of rows) {
        const tr = body.insertRow();
        cells.forEach((value,i)=>{
          const td = tr.insertCell();
          td.dataset.label = headers[i];
          td.textContent = value || '—';
        });
      }
      const wrap=node('div','','brief-grid');
      wrap.append(table);
      details.append(summary,wrap);
      if (brief) {
        const card=node('button','','brief-card '+kind);
        card.type='button';
        details.id='center-report-'+(++count);
        details.open=false;
        card.setAttribute('aria-controls',details.id);
        const sync=()=>{
          card.setAttribute('aria-expanded',String(details.open));
          card.title=details.open ? '상세 표 접기' : '상세 표 펼치기';
        };
        card.onclick=()=>{details.open=!details.open};
        details.ontoggle=sync;
        sync();
        const info=node('span','','brief-info');
        const [code,...name]=center.split(':');
        info.append(node('b',title),node('span',code.trim()+' · '+rows.length+'건'),node('span',name.join(':').trim()));
        const speech=node('span','','brief-speech');
        speech.append(...brief);
        const amount=node('strong','','brief-total');
        const match=/^([\d,.]+)\s*(\S+)$/.exec(value);
        if(match) amount.append(match[1],node('small',match[2]));
        else amount.textContent=value;
        card.append(icon,info,amount,speech);
        summary.lastChild.textContent=rows.length+'건';
        if (kind==='badge-downtime') pair.prepend(card);
        else pair.append(card);
      }
      return details;
    }
    for (const [,{label,plan,defects,stops,defectTotals,stopTotal}] of [...centers].sort(([a],[b])=>a.localeCompare(b,'ko'))) {
      const totals = new Map();
      for (const row of plan) {
        const total = totals.get(row.unit) ?? {planned:0,actual:0};
        total.planned += row.planned;
        total.actual += row.actual ?? 0;
        totals.set(row.unit,total);
      }
      if (plan.length && plan.every(row=>row.actual!==null) &&
          [...totals.values()].every(total=>total.actual>=total.planned)) {
        const rate=(actual,planned)=>planned>0 ? fmt.format(Math.round(1000*actual/planned)/10)+'%' : '—';
        const results=[...totals].map(([unit,{planned,actual}])=>[unit,planned,actual]);
        achieved.append(badge('badge-achieved',label,'품번별 상세',
          results.map(([unit,planned,actual])=>rate(actual,planned)+(results.length>1?' '+unit:'')).join(' · '),
          ['제품번호','생산계획','생산실적','달성률'],[
            ...plan.map(r=>[r.code,fmt.format(r.planned)+' '+r.unit,fmt.format(r.actual)+' '+r.unit,rate(r.actual,r.planned)]),
            ...results.map(([unit,planned,actual])=>['합계',fmt.format(planned)+' '+unit,fmt.format(actual)+' '+unit,rate(actual,planned)])
          ]));
      }
      const leadingUnits = new Set([...defectTotals].filter(([unit,total])=>total>0 && total===maxDefects.get(unit)).map(([unit])=>unit));
      if (leadingUnits.size) {
        const selected=defects.filter(r=>leadingUnits.has(r.unit));
        const codes=new Set(selected.map(r=>r.code).filter(Boolean));
        const amount=[...leadingUnits].map(unit=>fmt.format(defectTotals.get(unit))+' '+unit).join(' · ');
        reports.append(badge('badge-defects',label,'최다 불량',
          amount,
          ['제품번호','불량 유형','상세 내용','불량 수량'],
          selected.map(r=>{
            const prefix=r.type+' · ';
            const reason=r.reason?.startsWith(prefix) ? r.reason.slice(prefix.length) : r.reason;
            return [r.code,r.type,reason || '내용 미기재',fmt.format(r.quantity)+' '+r.unit];
          }),codes.size===1 && selected.every(r=>r.code)
            ? ['불량 ',node('b',amount),' 전량이 ',node('b',selected[0].code),'에서 발생했어요.']
            : ['불량 ',node('b',amount),'이 기록됐어요. 확인된 품번은 ',node('b',codes.size+'개'),'예요.']));
      }
      if (stopTotal>0 && stopTotal===maxStops) {
        const reasons=new Map();
        for(const r of stops) {
          const reason=r.name||'구분 미기재';
          if(Number.isFinite(r.quantity)) reasons.set(reason,(reasons.get(reason)||0)+r.quantity);
        }
        const [reason,duration]=[...reasons].sort((a,b)=>b[1]-a[1])[0];
        reports.append(badge('badge-downtime',label,'최장 비가동',fmt.format(stopTotal)+'분',
          ['시간대','비가동 구분','상세 내용','비가동 시간'],
          [...stops].sort((a,b)=>(a.start||'').localeCompare(b.start||'')).map(r=>[[r.start,r.end].filter(Boolean).join(' ~ '),r.name,r.memo,
            Number.isFinite(r.quantity) ? fmt.format(r.quantity)+'분' : '시간 미확인']),
          [reason+' ',node('b',fmt.format(duration)+'분'),' · 확인된 비가동 시간의 ',node('b',Math.round(duration/stopTotal*100)+'%'),'를 차지했어요.']));
      }
    }
    if (production.comparisons?.length) {
      const lines=achieved.childElementCount;
      const card=node('button','','brief-card badge-achieved');
      card.type='button';
      card.setAttribute('aria-controls',achieved.id);
      card.setAttribute('aria-expanded','false');
      const icon=node('span','','center-badge-icon');
      icon.setAttribute('aria-hidden','true');
      const info=node('span','','brief-info');
      info.append(node('b','생산계획 달성'),node('span','워크센터별 합계 기준'));
      const amount=node('strong',fmt.format(lines),'brief-total');
      amount.append(node('small','개 라인'));
      const speech=node('span',lines?'달성률 100% 이상 · 품번별 실적 보기':'달성이 확인된 라인이 없습니다.','brief-speech');
      card.append(icon,info,amount,speech);
      card.disabled=!lines;
      card.onclick=()=>{
        achieved.hidden=!achieved.hidden;
        card.setAttribute('aria-expanded',String(!achieved.hidden));
      };
      pair.prepend(card);
    }
    section.replaceChildren(node('h3','워크센터 배지 · 직전 실적일 '+day),content);
    section.badgeSnapshot = snapshot;
    section.hidden = !pair.childElementCount;
  } catch {
    if (generation===seq) section.hidden = true;
  }
}

async function loadDefects(day,generation,background) {
  const value = byId('defect-value');
  const detail = byId('defect-records');
  byId('defect-basis').textContent = day;
  try {
    const response = await teamFetch('/api/defects?'+new URLSearchParams({day}));
    if (!response.ok) throw new Error('불량 내역을 조회할 수 없습니다.');
    const data = scopedDefects(await response.json());
    if (generation!==seq) return;
    const amounts = Object.entries(data.totals).map(([unit,count])=>fmt.format(count)+' '+unit);
    const text=data.available ? amounts.join(' · ') || '등록 없음' : data.error ? '조회 실패' : '미수집';
    if (value.textContent!==text) {
      value.textContent=text;
      formatCardUnit(value);
    }
    detail.replaceChildren(node('p',day+' · ERP 불량내역현황','stock-range'));
    if (data.rows.length) detail.append(renderDefectCharts(data.rows,data.centerProduction));
    if (!data.rows.length) detail.append(node('p',data.error ||
      (data.available ? '집계 대상 불량이 없습니다.' : '이 실적일의 불량 내역이 아직 수집되지 않았습니다.'),'empty'));
    for (const row of data.rows) {
      const entry = node('div','','defect-entry');
      entry.append(node('strong',row.code+' · '+fmt.format(row.quantity)+' '+row.unit,'detail-alert'),
        node('p',[row.name,row.workCenter].filter(Boolean).join(' · ')),
        node('p',row.reason || 'ERP 불량 사유 미기재'));
      detail.append(entry);
    }
    if (data.rows.length && data.error) detail.append(node('p',data.error,'empty'));
  } catch (error) {
    if (generation!==seq || background) return;
    value.textContent = '조회 실패';
    detail.replaceChildren(node('p',error.message,'empty'));
  }
}

function renderDefectCharts(rows,centerProduction) {
  const section = node('section','');
  section.append(node('h3','워크센터별 유형별 불량률'),
    node('p','원형은 불량 유형별 구성비를 보여줍니다. 불량률은 같은 날 워크센터 생산수량 대비입니다.','empty'));
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([row.workCenter,row.unit]);
    if (!groups.has(key)) groups.set(key,{center:row.workCenter,unit:row.unit,counts:new Map()});
    const {counts} = groups.get(key);
    const type = row.type ?? row.reason?.split(' · ')[0];
    const label = type || '유형 미기재';
    counts.set(label,(counts.get(label)??0)+row.quantity);
  }
  const grid = node('div','','defect-charts');
  section.append(grid);
  const palette = ['#b51f2d','#a34a23','#694baa','#197594','#aa456c','#536c25'];
  const percent = new Intl.NumberFormat('ko-KR',{maximumFractionDigits:2});
  for (const {center,unit,counts} of groups.values()) {
    const produced = centerProduction?.[center?.split(':')[0].trim()]?.[unit];
    const types = [...counts].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0],'ko'));
    const total = types.reduce((sum,[,count])=>sum+count,0);
    const card = node('div','','attainment-card');
    card.append(node('h4',center || '워크센터 미기재'));
    const pie = node('div','','attainment-ring defect-ring');
    const rate = produced>0 ? percent.format(100*total/produced)+'%' : '미확인';
    pie.setAttribute('role','img');
    pie.setAttribute('aria-label',(center || '워크센터 미기재')+' 전체 불량률 '+rate);
    pie.append(node('strong',rate));
    card.append(pie,node('p',fmt.format(total)+' '+unit+' 불량 / '+(produced>0 ? fmt.format(produced)+' '+unit+' 생산' : '생산수량 미확인')));
    const list = node('ul','','defect-types');
    const segments = [];
    let offset = 0;
    types.forEach(([label,count],index)=>{
      const color = palette[index%palette.length];
      const next = index===types.length-1 ? 100 : offset+100*count/total;
      segments.push(color+' '+offset+'% '+next+'%');
      offset = next;
      const entry = node('li','');
      const swatch = node('span','','defect-swatch');
      swatch.style.backgroundColor = color;
      entry.append(swatch,node('span',label+' · '),node('strong',fmt.format(count)+' '+unit+
        (produced>0 ? ' · '+percent.format(100*count/produced)+'%' : ' · 불량률 미확인'),'detail-alert'));
      list.append(entry);
    });
    pie.style.background = 'conic-gradient('+segments.join(', ')+')';
    card.append(list);
    grid.append(card);
  }
  return section;
}

async function loadProductionGaps(day,params,generation) {
  const section = byId('production-gaps');
  section.replaceChildren(node('p',day+' 미달성 내역 조회 중','empty'));
  try {
    const query = new URLSearchParams({day,item:params.get('item'),center:params.get('center')});
    const response = await teamFetch('/api/production-gaps?'+query);
    if (!response.ok) throw new Error('미달성 내역을 조회할 수 없습니다.');
    const data = await response.json();
    if (generation!==seq) return;
    section.replaceChildren(node('p',day,'stock-range'));
    const grouped = new Map();
    for (const row of data.gaps) {
      const key = row.model+' · '+row.workCenter;
      if (!grouped.has(key)) grouped.set(key,[]);
      grouped.get(key).push(row);
    }
    for (const [label,rows] of grouped) {
      const details = node('details','','gap-detail gap-alert');
      details.append(node('summary',label+' · 미달성 '+rows.length+'개 품번'));
      const list = node('ul','');
      for (const row of rows.sort((a,b)=>b.shortage-a.shortage)) {
        const item = node('li','');
        item.append(node('strong',row.code),node('span',' 계획 '+fmt.format(row.planned)+' / 실적 '+fmt.format(row.actual)+' '+row.unit),
          node('strong',' · 미달 '+fmt.format(row.shortage)+' '+row.unit,'subtotal-shortage'));
        list.append(item);
      }
      details.append(list);
      section.append(details);
    }
    if (!grouped.size) section.append(node('p',data.hasPlan && data.hasActual ?
      '대조 가능한 데이터에서 미달성 품목이 확인되지 않았습니다.' : '같은 날짜의 생산계획과 실적이 모두 필요합니다.','empty'));
    if (data.unmapped || data.unverified) section.append(node('p','워크센터를 확정할 수 없거나 실적을 확인하지 못한 비교 항목 '+(data.unmapped+data.unverified)+'건은 집계에서 제외했습니다.','empty'));
    if (data.downtime.length) {
      const centers = new Map();
      for (const row of data.downtime) {
        const center = row.workCenter || '워크센터 미등록';
        if (!centers.has(center)) centers.set(center,{total:0,longest:0,known:0,rows:[]});
        const group = centers.get(center);
        group.rows.push(row);
        if (Number.isFinite(row.quantity)) {
          group.total += row.quantity;
          group.longest = Math.max(group.longest,row.quantity);
          group.known++;
        }
      }
      const totals = node('div','','downtime-totals');
      section.append(node('h4','워크센터별 비가동시간 합계'),totals);
      for (const [center,{total,longest,known,rows}] of [...centers].sort((a,b)=>b[1].total-a[1].total || a[0].localeCompare(b[0],'ko'))) {
        const timeLabel = known ? fmt.format(total)+'분' : '시간 미확인';
        const group = node('details','','gap-detail downtime-center-group');
        const heading = node('summary','');
        heading.append(node('span',center),node('strong',timeLabel));
        group.append(heading);
        const list = node('ul','');
        for (const row of rows.sort((a,b)=>(b.quantity ?? -1)-(a.quantity ?? -1))) {
          const highest = longest>0 && row.quantity===longest;
          const time = Number.isFinite(row.quantity) ? fmt.format(row.quantity)+'분' : '시간 미확인';
          list.append(node('li',row.name+' · '+row.start+' ~ '+row.end+' · '+time+
            (highest ? ' · 최장 비가동' : '')+(row.memo ? ' · '+row.memo : ''),highest ? 'downtime-longest' : undefined));
        }
        group.append(list);
        totals.append(group);
      }
    }
    if (data.downtimeError || !data.downtime.length) section.append(node('p',data.downtimeError ||
      (data.downtimeAvailable ? '조회된 비가동 기록이 없습니다.' : 'ERP 비가동 실적 미수집'),'empty'));
  } catch (error) {
    if (generation===seq) section.replaceChildren(node('p',error.message,'empty'));
  }
}

const trendObservers = new WeakMap();
function renderStockTrend(rows,from,to,workCenter) {
  renderDailyTrend(byId('trend'),rows,from,to,workCenter,'사내재고','openingStock',fmt,{comparison:{label:'목표재고',field:'goal'}});
}

function trendNote(label,messages) {
  const details = node('details','','trend-note');
  details.append(node('summary',label,'card-details'));
  for (const message of messages) details.append(node('p',message,'empty'));
  return details;
}

function renderDailyTrend(chart,rows,from,to,workCenter,metric,field,numberFormat,{calendar=false,pointNotes,displayNotes,comparison}={}) {
  trendObservers.get(chart)?.disconnect();
  chart.replaceChildren();
  const days = rowsByDayAndUnit(rows).reverse();
  const range = from===to ? from : from+' ~ '+to;
  chart.append(node('p',workCenter ? workCenter+' · '+range : range,'stock-range'));
  if (comparison) {
    const legend = node('div','','stock-trend-legend');
    legend.append(node('span',metric,'stock-trend-actual'),node('span',comparison.label,'stock-trend-target'));
    chart.append(legend);
    if (!rows.some(row=>Number.isFinite(row[comparison.field]))) {
      chart.append(node('p','선택 기간에 저장된 목표재고 기록이 없습니다.','empty'));
    }
  }
  if (!days.length) {
    chart.append(node('p','선택 기간에 수집된 '+metric+' 기록이 없습니다.','empty'));
    return;
  }
  const dayCount = (Date.parse(to)-Date.parse(from))/86400000+1;
  const calendarDays = [];
  const calendarIndex = new Map();
  if (calendar) {
    const recordedDays = new Set([...rows.map(row=>row.day),...(pointNotes?.keys() ?? [])]);
    for (let time=Date.parse(from); time<=Date.parse(to); time+=86400000) {
      const date = new Date(time);
      const day = date.toISOString().slice(0,10);
      const weekday = date.getUTCDay();
      if ((weekday===0 || weekday===6) && !recordedDays.has(day)) continue;
      calendarIndex.set(day,calendarDays.length);
      calendarDays.push(day);
    }
    if (calendarDays.length<dayCount) displayNotes?.add('기록이 없는 토요일과 일요일은 그래프에서 제외했습니다.');
  }
  const displayedDays = calendar ? calendarDays.length : dayCount;
  const plots = [];
  for (const unit of [...new Set(rows.map(row=>row.unit))].sort()) {
    const values = days.filter(items=>items[0].unit===unit).map(items=>({
      day:items[0].day,...fieldTotal(items,field),count:items.filter(row=>!Object.hasOwn(row,'goal')).length,
      goal:comparison ? fieldTotal(items,comparison.field) : null,
      restored:items[0].openingSource==='ERP 사내재고 과거 조회'
    }));
    const known = values.filter(value=>value.known);
    const goals = values.filter(value=>value.goal?.known).map(({day,goal})=>({day,sum:goal.sum}));
    const plotDays = values.filter(value=>value.known || value.goal?.known).map(value=>value.day);
    const canvas = node('canvas','','stock-plot');
    canvas.setAttribute('role','img');
    canvas.setAttribute('aria-label',range+' 일별 '+metric+(comparison ? ' 및 '+comparison.label : '')+' '+unit+(comparison ? ' 재고 비교 그래프' : ' 점선 그래프'));
    chart.append(node('p',unit,'unit'),canvas);
    plots.push({canvas,known,goals,plotDays,unit});
    const amounts = node('ul','','stock-points');
    for (const {day,sum,known,count,restored,goal} of values) {
      const amount = known ? numberFormat.format(sum)+' '+unit+(known<count ? ' (확인분)' : '') : '미확인';
      amounts.append(node('li',day+' · '+amount+(restored ? ' (ERP 재조회)' : '')+
        (comparison ? ' · 목표재고 '+(goal?.known ? numberFormat.format(goal.sum)+' '+unit : '미확인') : '')));
    }
    chart.append(amounts);
    if (known.length<displayedDays) {
      const message = '표시 기간 중 '+(displayedDays-known.length)+'일은 '+metric+' 기록이 없습니다.';
      if (calendar) displayNotes?.add(message+' 해당 날짜는 빈칸으로 표시합니다.');
      else chart.append(node('p',message+' 그래프는 확인된 날짜를 같은 간격으로 표시합니다.','empty'));
    }
  }
  const draw = () => {
    for (const {canvas,known,goals,plotDays,unit} of plots) {
      const width = canvas.clientWidth;
      if (!width) continue;
      const labelFont = '800 18px system-ui';
      const axisFont = '750 16px system-ui';
      const dateLaneHeight = 22;
      const labelLaneHeight = 24;
      const labelHalfHeight = 11;
      const ctx = canvas.getContext('2d');
      ctx.font = labelFont;
      const points = [...known,...goals];
      const labelWidth = points.reduce((max,{sum})=>Math.max(max,ctx.measureText(numberFormat.format(sum)).width),0);
      const dateText = day=>from.slice(0,4)===to.slice(0,4) ? day.slice(5).replace('-','.') : day;
      ctx.font=axisFont;
      const dateWidth = ctx.measureText(dateText(to)).width;
      const edgePadding = Math.ceil(Math.max(labelWidth,dateWidth)/2)+6;
      const sums = points.map(p=>p.sum);
      let min = Math.min(0,...sums), max = Math.max(1,...sums);
      let axisValues = [min,(min+max)/2,max];
      if (comparison && sums.length) {
        const low = Math.min(...sums), high = Math.max(...sums);
        const range = Math.max(high-low,Math.abs(high)*0.15,1);
        const base = 10**Math.floor(Math.log10(range/3));
        const step = Math.max(1,[1,2,2.5,5,10].find(n=>n*base>=range/3)*base);
        min = Math.floor(low/step)*step;
        max = Math.ceil(high/step)*step;
        if (max===min) max+=step;
        if (min>0 && low-min<step/2) min=Math.max(0,min-step/2);
        axisValues = Array.from({length:Math.floor((max-min)/step)+1},(_,i)=>max-i*step);
      }
      const axisWidth = Math.ceil(Math.max(...axisValues.map(value=>ctx.measureText(numberFormat.format(value)).width)));
      const axisGap = Math.ceil(labelWidth/2)+8;
      const left = Math.max(64,axisWidth+axisGap+4,edgePadding);
      const right = Math.max(left+1,width-edgePadding);
      const divisions = (calendar ? calendarDays.length : plotDays.length)-1;
      const spacing = (right-left)/Math.max(1,divisions);
      const lanes = Math.max(1,Math.min(known.length,Math.ceil((labelWidth+8)/spacing)));
      const quantityStep = Math.max(1,Math.ceil((labelWidth+8)/spacing));
      const dateLanes = calendar ? Math.min(4,Math.max(1,Math.ceil((dateWidth+8)/spacing))) : 1;
      const labelPadding = comparison ? 0 : (lanes-1)*labelLaneHeight;
      const top = 28+labelPadding;
      const comparisonPadding = comparison ? 22 : 0;
      const datePadding = 40+(dateLanes-1)*dateLaneHeight+comparisonPadding;
      const height = (comparison ? 175 : 155)+labelPadding+datePadding;
      canvas.style.height = height+'px';
      const ratio = window.devicePixelRatio || 1;
      const style = getComputedStyle(canvas);
      const plotColor = (property,fallback) => style.getPropertyValue(property).trim() || fallback;
      const gridColor = plotColor('--plot-grid','#dbe3ed');
      const axisColor = plotColor('--plot-axis','#233853');
      const lineColor = plotColor('--plot-line',style.getPropertyValue('--blueprint-blue').trim());
      const labelBackground = plotColor('--plot-label-bg','#fff');
      const labelColor = plotColor('--plot-label','#10294c');
      canvas.width = width*ratio;
      canvas.height = height*ratio;
      ctx.scale(ratio,ratio);
      const bottom=height-datePadding;
      const x = index=>divisions<=0 ? (left+right)/2 : left+index/divisions*(right-left);
      const plotIndex = new Map(plotDays.map((day,index)=>[day,index]));
      const pointX = day=>x(calendar ? calendarIndex.get(day) : plotIndex.get(day));
      const byDay = new Map(known.map(point=>[point.day,point]));
      const goalsByDay = new Map(goals.map(point=>[point.day,point]));
      const y = sum=>bottom-(sum-min)/(max-min)*(bottom-top);
      canvas.onpointermove = event=>{
        if (divisions<0) return;
        const index = Math.max(0,Math.min(divisions,Math.round((event.offsetX-left)/(right-left)*divisions)));
        const day = calendar ? calendarDays[index] : plotDays[index];
        const point = byDay.get(day);
        if (comparison) {
          const goal = goalsByDay.get(day);
          const amount = value=>value ? numberFormat.format(value.sum)+' '+unit : '미확인';
          canvas.title = day+' · '+metric+' '+amount(point)+' · '+comparison.label+' '+amount(goal);
          return;
        }
        canvas.title = point ? point.day+' · '+numberFormat.format(point.sum)+' '+unit+
          (pointNotes?.get(point.day) ? ' · '+pointNotes.get(point.day) : '') : day+' · 기록 없음';
      };
      ctx.font=axisFont;
      ctx.textBaseline='middle';
      ctx.textAlign='right';
      for (const value of axisValues) {
        ctx.strokeStyle=gridColor;
        ctx.beginPath();ctx.moveTo(left,y(value));ctx.lineTo(right,y(value));ctx.stroke();
        ctx.fillStyle=axisColor;ctx.fillText(numberFormat.format(value),left-axisGap,y(value));
      }
      const labelStep = Math.max(1,Math.ceil((dateWidth+8)/(spacing*dateLanes)));
      const drawDate = (index,lane=0)=>{
        const day = calendar ? calendarDays[index] : plotDays[index];
        const column = x(index);
        ctx.strokeStyle=gridColor;
        if (!comparison) {ctx.beginPath();ctx.moveTo(column,top);ctx.lineTo(column,bottom+5+comparisonPadding+lane*dateLaneHeight);ctx.stroke();}
        ctx.fillStyle=axisColor;ctx.textAlign='center';
        ctx.fillText(dateText(day),column,bottom+18+comparisonPadding+lane*dateLaneHeight);
      };
      if (divisions>=0) {
        if (calendar && labelStep===1) {
          for (let index=0; index<=divisions; index++) drawDate(index,index%dateLanes);
        } else {
          for (let index=0; index<=divisions-labelStep; index+=labelStep) drawDate(index);
          drawDate(divisions);
        }
      }
      function drawLine(series,color,axisIndex,dash,target=false) {
        if (!series.length) return;
        ctx.save();
        ctx.strokeStyle=color;
        ctx.lineWidth=comparison && !target ? 3.5 : 2;
        ctx.lineJoin='round';
        ctx.setLineDash(dash);
        ctx.beginPath();
        series.forEach(({day,sum},index)=>{
          if (index && (!axisIndex || axisIndex.get(day)-axisIndex.get(series[index-1].day)===1)) ctx.lineTo(pointX(day),y(sum));
          else ctx.moveTo(pointX(day),y(sum));
        });
        ctx.stroke();
        if(comparison && !target) {
          ctx.lineTo(pointX(series.at(-1).day),bottom);
          ctx.lineTo(pointX(series[0].day),bottom);
          const fade=ctx.createLinearGradient(0,top,0,bottom);
          fade.addColorStop(0,'rgba(0,109,105,.2)');
          fade.addColorStop(1,'rgba(0,109,105,.01)');
          ctx.fillStyle=fade;
          ctx.fill();
        }
        ctx.setLineDash([]);
        ctx.lineWidth=2;
        ctx.fillStyle=target ? '#fff' : color;
        ctx.strokeStyle=target ? color : '#fff';
        for(const {day,sum} of series) {
          ctx.beginPath();
          if(target) ctx.rect(pointX(day)-4.5,y(sum)-4.5,9,9);
          else ctx.arc(pointX(day),y(sum),comparison ? 6 : 4,0,2*Math.PI);
          ctx.fill();
          if(comparison) ctx.stroke();
        }
        ctx.restore();
      }
      const goalColor = plotColor('--plot-goal','#556a82');
      drawLine(known,lineColor,calendar ? calendarIndex : null,comparison ? [] : [6,4]);
      drawLine(goals,goalColor,plotIndex,[8,6],true);
      ctx.font=labelFont;
      ctx.textAlign='center';
      const showQuantity = day=>{
        const index = plotIndex.get(day);
        return index===divisions || (index%quantityStep===0 && divisions-index>=quantityStep);
      };
      const drawQuantity = ({day,sum},textY,color)=>{
        const label = numberFormat.format(sum);
        const center = pointX(day);
        if (!comparison) {
          const half = ctx.measureText(label).width/2+3;
          ctx.fillStyle=labelBackground;
          ctx.fillRect(center-half,textY-labelHalfHeight,half*2,labelHalfHeight*2);
        }
        ctx.fillStyle=color;
        ctx.fillText(label,center,textY);
      };
      if (comparison) {
        for (const day of plotDays) {
          if (!showQuantity(day)) continue;
          const actual = byDay.get(day);
          const goal = goalsByDay.get(day);
          const actualHigher = actual && (!goal || actual.sum>=goal.sum);
          if (actual) drawQuantity(actual,y(actual.sum)+(actualHigher ? -15 : 15),lineColor);
          if (goal) drawQuantity(goal,y(goal.sum)+(actualHigher ? 15 : -15),goalColor);
        }
      } else {
        known.forEach((point,index)=>drawQuantity(point,
          lanes===1 ? y(point.sum)-15 : top-15-(index%lanes)*labelLaneHeight,labelColor));
      }
    }
  };
  draw();
  const observer = new ResizeObserver(draw);
  trendObservers.set(chart,observer);
  observer.observe(chart);
}

// These three summaries read local saved reports only; no refresh endpoint is used.
let overviewKey = '';
let overviewRequest = 0;
function latestOverviewStamp(data) { return data.latest?.updated ?? ''; }
function clearOverview(output) {
  for (const chart of output.querySelectorAll('.productivity-metric-chart')) trendObservers.get(chart)?.disconnect();
  output.replaceChildren();
}
function overviewSummary(output,items) {
  const summary = node('div','','overview-summary');
  for (const [label,value,tone] of items) {
    const item = node('div','','overview-stat');
    if (tone) item.dataset.tone = tone;
    item.append(node('span',label),node('strong',value));
    summary.append(item);
  }
  output.append(summary);
}
function overviewBars(output,title,entries,unit) {
  const section = node('section','','overview-plot');
  section.append(node('h3',title));
  const maximum = Math.max(1,...entries.map(entry=>entry.value).filter(Number.isFinite));
  if (!entries.length) section.append(node('p','저장된 자료가 없습니다.','empty'));
  for (const entry of entries) {
    const row = node('div','','overview-bar-row');
    const label = node('span',entry.label,'overview-bar-label');
    label.title = entry.label;
    const track = node('span','','overview-bar-track');
    const bar = node('span','','overview-bar');
    bar.style.width = (Number.isFinite(entry.value) ? Math.max(0,entry.value)/maximum*100 : 0)+'%';
    if (entry.tone) bar.dataset.tone = entry.tone;
    track.append(bar);
    row.append(label,track,node('span',Number.isFinite(entry.value) ? productivityFormat.format(entry.value)+' '+unit : '미확인','overview-bar-value'));
    section.append(row);
  }
  output.append(section);
}
function overviewTrend(output,title,rows,from,to,field,unit) {
  const section = node('section','','overview-plot productivity-metric');
  const plot = node('div','','productivity-metric-chart');
  section.append(node('h3',title+' · '+unit),plot);
  output.append(section);
  renderDailyTrend(plot,rows.map(row=>({...row,unit})),from,to,'',title,field,productivityFormat,{calendar:true});
}
function renderStockOverview(data) {
  const output = byId('stock-overview');
  clearOverview(output);
  const rows = data.rows ?? [];
  const count = status=>rows.filter(row=>row.status===status).length;
  overviewSummary(output,[['비교 품목',rows.length+'건'],['목표 미달',count('low')+'건','shortage'],['비교 제외',count('unknown')+'건']]);
  output.append(node('p',data.day+' · 전체 워크센터'+(data.requestedDay ? ' · 선택일 자료가 없어 최근 저장일 표시' : ''),'overview-period'));
  if (data.error || !data.available) output.append(node('p',data.error || '저장된 목표재고 자료가 없습니다.','empty'));
  overviewBars(output,'목표재고 대비 품목 분포',[
    {label:'목표 미달',value:count('low'),tone:'shortage'},
    {label:'목표 이상 · 2배 미만',value:count('normal')},
    {label:'목표의 2배 이상',value:count('high')},
    {label:'목표 0 · 재고 있음',value:count('noGoal')},
    {label:'비교 제외',value:count('unknown'),tone:'muted'}
  ],'건');
}
function renderProductivityOverview(data,from,to) {
  const output = byId('productivity-overview');
  clearOverview(output);
  const rows = data.rows ?? [];
  const days = [...new Set(rows.map(row=>row.day))].sort();
  const day = days.at(-1);
  const latest = rows.filter(row=>row.day===day);
  const times = rows.filter(row=>Number.isFinite(row.downtimeMinutes));
  overviewSummary(output,[['최근 실적일',day || '자료 없음'],['확인 워크센터',new Set(latest.map(row=>row.workCenter)).size+'개'],['보고서 비가동 합계',times.length ? productivityFormat.format(times.reduce((sum,row)=>sum+row.downtimeMinutes,0))+' 분' : '자료 없음']]);
  output.append(node('p',from+' ~ '+to+' · 전체 워크센터 · 생산성은 최근 저장 실적일, 비가동은 생산성 보고서 확인분 기준','overview-period'));
  if (data.error) output.append(node('p',data.error,'empty'));
  const plots = node('div','','overview-plots');
  output.append(plots);
  const top = [...latest].sort((a,b)=>(b.quantity ?? -Infinity)-(a.quantity ?? -Infinity)).slice(0,8);
  overviewBars(plots,'총생산성 · 최근 실적 상위 8개',top.map(row=>({label:row.workCenter,value:row.quantity})),'EA/HR');
  const byCenter = new Map();
  for (const row of times) byCenter.set(row.workCenter,(byCenter.get(row.workCenter) ?? 0)+row.downtimeMinutes);
  overviewBars(plots,'기간 비가동시간 · 상위 8개',[...byCenter].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([label,value])=>({label,value})),'분');
}
function renderMonthlyOverview(analysis,report,month) {
  const output = byId('monthly-overview');
  clearOverview(output);
  const daily = report.daily ?? [];
  const units = [...new Set(daily.map(row=>row.unit))];
  const totals = field=>units.map(unit=>{
    const confirmed = daily.filter(row=>row.unit===unit && Number.isFinite(row[field]));
    return confirmed.length ? productivityFormat.format(confirmed.reduce((sum,row)=>sum+row[field],0))+' '+unit : '';
  }).filter(Boolean).join(' · ') || '자료 없음';
  const defects = Object.entries(analysis.defectTotals ?? {}).map(([unit,n])=>productivityFormat.format(n)+' '+unit).join(' · ') || (analysis.defectDays ? '등록 수량 0' : '자료 없음');
  overviewSummary(output,[['월 생산 실적',totals('production')],['월 불량수량',defects],['월 비가동 합계',(analysis.downtimeByCenter ?? []).length ? productivityFormat.format(analysis.downtimeTotal)+' 분' : '자료 없음']]);
  output.append(node('p',month+' · 전체 워크센터 · 비가동 실적등록 기준 · 기록 없는 날짜는 0으로 보완하지 않습니다.','overview-period'));
  const plots = node('div','','overview-plots');
  output.append(plots);
  for (const unit of units) {
    const rows = daily.filter(row=>row.unit===unit);
    overviewTrend(plots,'일별 생산 실적',rows,analysis.from,analysis.to,'production',unit);
    overviewTrend(plots,'일별 불량수량',rows,analysis.from,analysis.to,'defects',unit);
  }
  overviewTrend(plots,'일별 비가동시간',analysis.downtimeDaily ?? [],analysis.from,analysis.to,'quantity','분');
}
async function loadInlineOverviews(day,stamp) {
  if (!day) return;
  const from = byId('from').value || day;
  const to = byId('to').value || day;
  const month = day.slice(0,7);
  const key = [day,from,to,stamp].join('|');
  if (key===overviewKey) return;
  overviewKey = key;
  const request = ++overviewRequest;
  const readSaved = async path=>{
    const response = await teamFetch(path);
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || '저장 자료를 불러오지 못했습니다.');
    return data;
  };
  const jobs = [
    ['stock-overview',()=>readSaved('/api/stock-targets?'+new URLSearchParams({day,fallback:'latest'})),renderStockOverview],
    ['productivity-overview',()=>readSaved('/api/productivity?'+new URLSearchParams({from,to})),data=>renderProductivityOverview(data,from,to)],
    ['monthly-overview',()=>Promise.all([
      readSaved('/api/monthly?'+new URLSearchParams({month,view:'analysis'})),
      readSaved('/api/monthly?'+new URLSearchParams({month}))
    ]),([analysis,report])=>renderMonthlyOverview(analysis,report,month)]
  ];
  await Promise.all(jobs.map(async ([id,read,render])=>{
    try { const data = await read(); if (request===overviewRequest) render(data); }
    catch (error) {
      if (request!==overviewRequest) return;
      overviewKey = '';
      const output = byId(id); clearOverview(output);
      output.append(node('p','저장 자료 표시 실패 · '+error.message,'empty'));
    }
  }));
}

let productivityRequest = 0;
const productivityFormat = new Intl.NumberFormat('ko-KR',{maximumFractionDigits:2});
async function loadProductivity() {
  const request = ++productivityRequest;
  const chart = byId('productivity-trend');
  const center = byId('productivity-center');
  const previous = center.value;
  const from = byId('productivity-from').value;
  const to = byId('productivity-to').value;
  for (const metric of chart.querySelectorAll('.productivity-metric-chart')) trendObservers.get(metric)?.disconnect();
  chart.replaceChildren(node('p','생산성과 비가동시간 조회 중','empty'));
  try {
    const response = await teamFetch('/api/productivity?'+new URLSearchParams({from,to}));
    const data = await response.json();
    if (request!==productivityRequest) return;
    if (!response.ok) throw new Error(data.message);
    center.replaceChildren(new Option('전체 워크센터',''),...data.centers.map(([code,label])=>new Option(label,code)));
    if (data.centers.some(([code])=>code===previous)) center.value = previous;
    const selected = center.value ? data.centers.filter(([code])=>code===center.value) : data.centers;
    const displayNotes = new Set();
    chart.replaceChildren();
    for (const [code,workCenter] of selected) {
      const rows = data.rows.filter(row=>row.workCenter.split(':')[0].trim()===code);
      const downtimeRows = (data.downtimeRows ?? []).filter(row=>row.workCenter.split(':')[0].trim()===code);
      const group = node('section','','productivity-center-group');
      if (!center.value) group.append(node('h3',workCenter));
      chart.append(group);
      renderProductivityCenter(group,rows,downtimeRows,from,to,workCenter,displayNotes);
    }
    if (!selected.length) chart.append(node('p','선택 기간에 저장된 워크센터 자료가 없습니다.','empty'));
    if (displayNotes.size) chart.prepend(trendNote('그래프 표시 기준',displayNotes));
    if (data.rows.length) chart.append(node('p','총생산성과 실생산성은 ERP의 품번별 지표에서 각각 환산한 시간으로 가중 집계합니다. 비가동시간은 ERP 생산성 보고서의 시간 합계를 분으로 표시합니다.','empty'));
    if (data.error) chart.append(node('p',data.error,'empty'));
  } catch (error) {
    if (request===productivityRequest) chart.replaceChildren(node('p',error.message,'empty'));
  }
}

function renderProductivityCenter(group,rows,downtimeRows,from,to,workCenter,displayNotes) {
  const downtimeByDay = new Map();
  for (const row of downtimeRows) {
    if (!downtimeByDay.has(row.day)) downtimeByDay.set(row.day,[]);
    downtimeByDay.get(row.day).push(row);
  }
  const metrics = node('div','','productivity-metrics');
  group.append(metrics);
  for (const [label,field,unit] of [['총생산성','quantity','EA/HR'],
    ['실생산성','actualProductivity','EA/HR'],['비가동시간','downtimeMinutes','분']]) {
    const panel = node('section','','productivity-metric');
    panel.dataset.metric = field;
    const plot = node('div','','productivity-metric-chart');
    panel.append(node('h3',label+' · '+unit),plot);
    metrics.append(panel);
    const series = rows.map(row=>({...row,unit}));
    const pointNotes = new Map();
    if (field==='downtimeMinutes') {
      for (const [day,entries] of downtimeByDay) {
        const records = entries.filter(row=>!row.coverage);
        const reasons = [...new Set(records.map(row=>row.name))];
        const recorded = records.reduce((total,row)=>total+row.quantity,0);
        if (reasons.length) pointNotes.set(day,'비가동 실적등록 '+productivityFormat.format(recorded)+'분 · '+reasons.join(' · '));
      }
    }
    renderDailyTrend(plot,series,from,to,workCenter,label,field,productivityFormat,{calendar:true,pointNotes,displayNotes});
    const confirmed = series.filter(row=>Number.isFinite(row[field]));
    if (field==='downtimeMinutes' && confirmed.length) {
      const sum = confirmed.reduce((total,row)=>total+row.downtimeMinutes,0);
      panel.append(node('p','조회 기간 확인분 합계 '+productivityFormat.format(sum)+'분','downtime-total'));
      for (const {day,downtimeMinutes} of series.filter(row=>row.downtimeMinutes>0 || pointNotes.has(row.day))) {
        const entries = downtimeByDay.get(day) ?? [];
        const records = entries.filter(row=>!row.coverage);
        const details = node('details','','gap-detail');
        details.open = true;
        const registered = records.reduce((total,row)=>total+row.quantity,0);
        const registeredLabel = records.length ? ' · 비가동 실적등록 '+productivityFormat.format(registered)+'분' : '';
        details.append(node('summary',day+' · 생산성 보고서 '+productivityFormat.format(downtimeMinutes)+'분'+registeredLabel));
        if (records.length) {
          const list = node('ul','');
          for (const row of records) {
            list.append(node('li',row.name+' · ERP 등록 '+productivityFormat.format(row.quantity)+'분'+
              (row.memo ? ' · '+row.memo : '')));
          }
          details.append(list);
        } else {
          details.append(node('p',entries.length ? '같은 날 ERP 비가동 실적등록 내역이 없습니다.' :
            '같은 날 ERP 비가동 사유를 아직 확인하지 못했습니다.','empty'));
        }
        panel.append(details);
      }
    }
  }
}

let stockTargetRequest = 0;
let stockTargetData;
async function loadStockTargets(useLatest = false) {
  const request = ++stockTargetRequest;
  const date = byId('stock-target-day');
  const day = date.value;
  const output = byId('stock-target-rows');
  stockTargetData = null;
  byId('stock-target-summary').replaceChildren();
  if (!date.validity.valid) {
    output.replaceChildren(node('p','재고 조회일을 선택하세요.','empty'));
    return;
  }
  output.replaceChildren(node('p','목표재고 조회 중','empty'));
  try {
    const params = new URLSearchParams({day});
    if (useLatest) params.set('fallback','latest');
    const response = await teamFetch('/api/stock-targets?'+params);
    const data = await response.json();
    if (request!==stockTargetRequest) return;
    if (!response.ok) throw new Error(data.message);
    stockTargetData = data;
    date.value = data.day;
    const centers = new Map();
    for (const row of data.rows) for (const label of row.centers) centers.set(label.split(':')[0].trim(),label);
    const picker = byId('stock-target-center');
    const preferred = byId('center').value;
    picker.replaceChildren(new Option('전체',''),...[...centers].sort().map(([code,label])=>new Option(label,code)));
    if (centers.has(preferred)) picker.value = preferred;
    renderStockTargets();
  } catch (error) {
    if (request===stockTargetRequest) output.replaceChildren(node('p',error.message,'empty'));
  }
}

function renderStockTargets() {
  if (!stockTargetData) return;
  const {rows,day,available,error,requestedDay,requestedError} = stockTargetData;
  const output = byId('stock-target-rows');
  const summary = byId('stock-target-summary');
  const center = byId('stock-target-center').value;
  const filter = byId('stock-target-filter').value;
  const statusLabels = {high:'목표의 2배 이상',low:'목표 미달',noGoal:'목표 0 · 재고 있음',normal:'목표 이상',unknown:'미확인'};
  const scoped = rows.filter(row=>!center || row.centers.some(label=>label.split(':')[0].trim()===center));
  const visible = scoped.filter(row=>filter==='all' || row.status===filter);
  const count = status=>scoped.filter(row=>row.status===status).length;
  output.replaceChildren();
  summary.replaceChildren(node('p',day+' · '+activeTeam.factory+' 창고별 재고조회 목표 / 일자별 생산계획등록 사내재고','stock-range'),
    node('p','목표의 2배 이상 '+count('high')+'건 · 목표 미달 '+count('low')+'건 · 비교 제외 '+count('unknown')+'건'));
  if (visible.some(row=>row.goal==null)) summary.append(node('p','목표재고 자료가 없는 품목은 0으로 표시하고 비교에서 제외합니다.','stock-range'));
  if (requestedDay) summary.prepend(node('p',requestedDay+' 사내재고 자료가 없어 최근 저장일 '+day+' 자료를 표시합니다.','empty'));
  if (requestedError) summary.prepend(node('p',requestedError,'empty'));
  if (error || !available) summary.append(node('p',error || '이 기준일의 ERP 목표재고가 아직 수집되지 않았습니다.','empty'));
  if (!rows.some(row=>Number.isFinite(row.actual))) output.append(node('p','이 기준일에 저장된 사내재고가 없습니다.','empty'));
  if (!visible.length) {
    output.append(node('p','선택 조건에 표시할 품번이 없습니다.','empty'));
    return;
  }
  const table = node('table','','target-comparison');
  const headings = table.createTHead().insertRow();
  for (const label of ['워크센터','품번','단위','목표재고','사내재고','목표 대비','상태']) {
    const th = node('th',label);
    th.scope = 'col';
    headings.append(th);
  }
  const format = amount=>Number.isFinite(amount) ? fmt.format(amount) : '미확인';
  const percent = new Intl.NumberFormat('ko-KR',{style:'percent',maximumFractionDigits:1});
  const tbody = table.createTBody();
  for (const row of visible.sort((a,b)=>a.centers.join().localeCompare(b.centers.join(),'ko') || a.code.localeCompare(b.code,'ko'))) {
    const tr = tbody.insertRow();
    const label = row.centers.length>1 ? '공유 · '+row.centers.map(x=>x.split(':')[0].trim()).join(' / ') : row.centers[0] || '미분류';
    for (const text of [label,row.code,row.unit,format(row.goal ?? 0),format(row.actual),row.ratio===null ? '—' : percent.format(row.ratio)]) {
      tr.append(node('td',text));
    }
    const status = row.goal==null ? '목표 자료 없음' : row.goal===0 && row.actual===0 ? '목표 일치' : statusLabels[row.status];
    tr.append(node('td',status,'target-'+row.status));
  }
  output.append(table);
}

const mascotIntro = byId('wooshin-intro');
const mascotChecking = mascotIntro.querySelector('.wooshin-checking');
const firstWalker = mascotIntro.querySelector('.wooshin-walker');
const firstSprite = firstWalker.querySelector('.wooshin-walk-sprite');

mascotIntro.addEventListener('animationend',event=>{
  if (!mascotIntro.classList.contains('is-refreshing')) return;
  if (event.target===firstWalker && event.animationName==='wooshin-meet') {
    mascotIntro.classList.add('is-spinning');
  } else if (event.target===firstSprite && event.animationName==='wooshin-spin') {
    mascotIntro.classList.remove('is-spinning');
  }
});

function showMascotRefresh(running) {
  mascotIntro.classList.remove('is-spinning');
  mascotIntro.classList.add('is-settled');
  // Reset the opening scene before replaying it for this refresh.
  if (running) void mascotIntro.offsetWidth;
  mascotIntro.classList.toggle('is-settled',!running);
  mascotIntro.classList.toggle('is-refreshing',running);
  mascotChecking.hidden = !running;
}

async function action(kind) {
  if (activeAction) return;
  const dateControl = byId('erp-day');
  if (kind === 'refresh' && !dateControl.reportValidity()) return;
  const day = dateControl.value;
  activeAction = kind;
  const refresh = byId('refresh');
  const originalTitle = document.title;
  const progress = byId('refresh-progress');
  dateControl.disabled = refresh.disabled = byId('login').disabled = true;
  byId('shared-update').disabled = true;
  if (kind === 'refresh') {
    document.title = '갱신 중 · ' + originalTitle;
    showMascotRefresh(true);
    refresh.textContent = '갱신 중…';
    progress.hidden = false;
    byId('status').textContent = '갱신 중';
    byId('status').parentElement.dataset.error = false;
  }
  actionMessage = kind === 'login' ? 'Chrome에서 ERP에 로그인하고 창을 열어 두세요.' : day + ' ERP 생산 실적과 납품계획을 읽고 재고를 계산하고 있습니다.';
  byId('message').textContent = actionMessage;
  try {
    const mode = byId('metric').value === 'planning' ? 'planning' : 'actual';
    const target = '/api/' + kind + (kind === 'refresh' ? '?' + new URLSearchParams({day,mode}) : '');
    const response = await teamFetch(target,{method:'POST',headers:{'X-Dashboard-Action':'1'}});
    const data = await response.json();
    actionMessage = data.message || (kind === 'login' ? 'ERP 로그인 후 지금 갱신을 누르세요.' :
      data.status === 'ok' ? '생산 실적, 납품계획과 사내재고 갱신을 완료했습니다.' : '갱신에 실패했습니다.');
  } catch {
    actionMessage = '요청이 중단됐습니다. 로컬 프로그램 상태를 확인하세요.';
  } finally {
    activeAction = null;
    if (kind==='refresh') {document.title=originalTitle;showMascotRefresh(false);}
    progress.hidden = true;
    refresh.textContent = '지금 갱신';
    dateControl.disabled = refresh.disabled = byId('login').disabled = false;
    byId('shared-update').disabled = false;
    await load();
  }
}
let componentStockResult;
let componentStockRequest = 0;
let arrivalVerification;
const componentQuantity = value=>Number.isFinite(value) ? fmt.format(value) : '미확인';
async function loadComponentStock(day) {
  if (!day) return;
  const request = ++componentStockRequest;
  let result;
  try {
    const response = await teamFetch('/api/component-stock?'+new URLSearchParams({day}));
    if (!response.ok) throw new Error('외주품 재고를 불러오지 못했습니다.');
    result = await response.json();
    try {
      const arrivalResponse = await teamFetch('/api/component-arrivals?'+new URLSearchParams({day}));
      if (!arrivalResponse.ok) throw new Error('납품 조회 확인자료를 불러오지 못했습니다.');
      const verification = await arrivalResponse.json();
      if (request===componentStockRequest) arrivalVerification = verification;
    } catch (error) {
      if (request===componentStockRequest) arrivalVerification={day,team:activeTeam.id,items:result.rows.filter(row=>row.shortage>0).map(row=>({code:row.code,status:'error',message:error.message}))};
    }
  } catch (error) {
    result = {day,rows:[],error:error.message};
  }
  if (request!==componentStockRequest) return;
  componentStockResult = result;
  const picker = byId('component-stock-center');
  const selected = picker.value;
  const centers = [...new Set(result.rows.flatMap(row=>row.products.flatMap(product=>product.centers)))].sort();
  picker.replaceChildren(new Option('전체 워크센터',''),...centers.map(center=>new Option(center,center)));
  if (centers.includes(selected)) picker.value = selected;
  const shortages = result.rows.filter(row=>row.shortage>0).length;
  const unknown = result.rows.filter(row=>!Number.isFinite(row.shortage)).length;
  const value = byId('component-stock-value');
  value.classList.toggle('has-shortage',shortages>0);
  value.classList.toggle('is-clear',!shortages && !result.error && !!result.savedAt && !unknown);
  value.textContent = shortages ? '부족 '+fmt.format(shortages)+'건' : result.error ? '조회 실패' :
    !result.savedAt ? '수집 대기' : unknown ? '부족 미확인' : '부족 없음';
  renderComponentStock();
}

const arrivalDemoItems = [
  {product:'제품 A',center:'153K30',centerName:'153K30 · KA4 CTR LINE',code:'외주품 A-01',name:'플랜지 ASSY',required:200,shortage:100,supplier:'○○정공',statement:200,timeKey:'a'},
  {product:'제품 B',center:'153Q10',centerName:'153Q10 · MQ4 MAIN LINE',code:'외주품 B-02',name:'브라켓',required:150,shortage:80,supplier:'△△산업',statement:50,timeKey:'b'},
  {product:'제품 C',center:'153D30',centerName:'153D30 · TK1 CTR LINE',code:'외주품 C-03',name:'파이프 SUB',required:120,shortage:40,supplier:'□□테크',statement:null,timeKey:null}
];
const arrivalDemoTimes = {a:'14:00',b:'11:00'};
const arrivalTimeStorageKey = 'wooshin-arrival-times-v1-'+activeTeam.id;
let supplierArrivalTimes = {};
try { supplierArrivalTimes = JSON.parse(localStorage.getItem(arrivalTimeStorageKey) || '{}') || {}; } catch {}
function renderLiveArrival() {
  const output = byId('arrival-live-rows');
  const settings = byId('arrival-live-setting-fields');
  output.replaceChildren(); settings.replaceChildren();
  if (!componentStockResult) { byId('arrival-live-summary').textContent='저장된 부족 부품을 불러오는 중입니다.'; return; }
  const day = componentStockResult.day;
  const all = arrivalGuide(componentStockResult,arrivalVerification,day,activeTeam.id);
  const query = byId('component-stock-item').value.trim().toUpperCase();
  const selectedCenter = byId('component-stock-center').value;
  const rows = all.filter(row=>(!selectedCenter || row.products.some(product=>product.centers.includes(selectedCenter))) &&
    (!query || [row.code,row.name,...row.products.map(product=>product.code)].some(value=>value?.toUpperCase().includes(query))));
  const found = rows.filter(row=>row.status==='found').length;
  byId('arrival-live-summary').textContent=day+' · 실제 부족 '+rows.length+'건 · 당일 명세서 확인 '+found+'건 · 납품 조회 결과';
  for (const row of rows) {
    const tr=node('tr',''); const part=node('td','');
    part.append(node('strong',row.code),node('small',row.name));
    const products=node('details','','component-product-details'); products.append(node('summary','제품 '+row.products.length+'개'));
    for(const product of row.products) products.append(node('small',product.code+' · '+product.centers.join(' / ')));
    part.append(products);tr.append(part,node('td',componentQuantity(row.required)+' '+row.unit,'number'),node('td',componentQuantity(row.total)+' '+row.unit,'number'),node('td',componentQuantity(row.shortage)+' '+row.unit,'number arrival-demo-shortage'));
    const suppliers=[...new Set(row.deliveries.map(item=>item.supplier))];
    tr.append(node('td',suppliers.join(' / ') || (row.suppliers ?? []).map(item=>item.supplier).join(' / ') || '미확인'));
    const statement=node('td','');
    if(row.status==='found') {
      const amount=(n,label,cls='')=>statement.append(node('strong',fmt.format(n)+' '+row.unit+' '+label,'arrival-live-quantity '+cls));
      if(row.receivedQuantity>0) amount(row.receivedQuantity,'입고완료','received');
      if(row.statementQuantity>0) amount(row.statementQuantity,'입고예정');
      if(row.uncertain || !(row.receivedQuantity || row.statementQuantity)) statement.append(node('small','입고수량 확인 필요'));
    }
    const labels={found:'당일 명세서 확인','not-found':'당일 조회 결과 없음','not-checked':'아직 조회하지 않음',error:'조회 확인 실패'};
    if(row.status!=='found') statement.append(node('span',labels[row.status],'arrival-demo-unconfirmed'));
    const statementDetails=node('details','','arrival-live-details');
    statementDetails.append(node('summary','상세보기'),node('small',labels[row.status]));
    for(const item of row.deliveries) {
      statementDetails.append(node('small',item.supplier+' · 납품번호 '+item.deliveryNo),node('small',fmt.format(item.quantity)+' '+item.unit+' · '+item.receiptStatus));
    }
    if(row.checkedAt) statementDetails.append(node('small','확인 '+dateTime.format(new Date(row.checkedAt))));
    if(row.message) statementDetails.append(node('small',row.message));
    statement.append(statementDetails);
    const time=node('td','','arrival-demo-time');
    if(row.status!=='found') {time.classList.add('arrival-demo-time-unknown');time.append(node('strong','입고 판단 보류'),node('small','당일 납품 확인 필요'));}
    if(row.status==='found' && !row.pendingSuppliers.length) time.append(node('strong','—'));
    for(const supplier of row.pendingSuppliers) {
      const saved=supplierArrivalTimes[supplier];
      const value=typeof saved==='string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(saved) ? saved : '';
      if(value) {const [h,m]=value.split(':').map(Number);time.append(node('strong',(h<12?'오전 ':'오후 ')+(h%12 || 12)+':'+String(m).padStart(2,'0')+'경'),node('small','업체별 평소 입고시간 기준'));}
      else time.append(node('strong','시간 미설정','arrival-live-unset'),node('small','업체별 평소 입고시간 기준'));
      if(suppliers.length>1) time.append(node('small',supplier));
    }
    tr.append(statement,time);
    ['외주품번 / 품목명','필요수량','재고수량','부족수량','업체','입고현황','입고예정시간'].forEach((label,index)=>{tr.cells[index].dataset.label=label;});
    output.append(tr);
  }
  if(!rows.length) {const td=output.insertRow().insertCell();td.colSpan=7;td.textContent=componentStockResult.error || '선택 조건에 확인된 부족 외주품이 없습니다.';}
  for(const supplier of [...new Set(all.flatMap(row=>row.deliveries.map(item=>item.supplier)))]) {
    const label=node('label',supplier);const input=node('input','');input.type='time';input.dataset.supplier=supplier;
    if(typeof supplierArrivalTimes[supplier]==='string') input.value=supplierArrivalTimes[supplier];
    label.append(input);settings.append(label);
  }
}
byId('arrival-live-apply').addEventListener('click',()=>{
  const fields=[...byId('arrival-live-setting-fields').querySelectorAll('input')];
  if(fields.some(field=>!field.reportValidity())) return;
  const next={...supplierArrivalTimes};for(const field of fields) next[field.dataset.supplier]=field.value;
  try {localStorage.setItem(arrivalTimeStorageKey,JSON.stringify(next));supplierArrivalTimes=next;renderLiveArrival();byId('arrival-live-setting-status').textContent='이 PC의 현황판에만 반영했습니다. ERP는 변경하지 않았습니다.';}
  catch {byId('arrival-live-setting-status').textContent='이 PC에 시간을 보관하지 못했습니다.';}
});
function renderArrivalDemo() {
  const output = byId('arrival-demo-rows');
  const query = byId('component-stock-item').value.trim().toUpperCase();
  const center = byId('component-stock-center').value.split(':')[0].trim();
  const rows = arrivalDemoItems.filter(row=>(!center || row.center===center) &&
    (!query || [row.product,row.code,row.name,row.supplier].some(value=>value.toUpperCase().includes(query))));
  output.replaceChildren();
  const confirmed = rows.filter(row=>Number.isFinite(row.statement));
  byId('arrival-demo-summary').textContent = '예시 부족 품목 '+rows.length+'건 · 당일 명세서 확인 '+confirmed.length+'건 · 미확인 '+(rows.length-confirmed.length)+'건';
  const partCell = (primary,secondary)=>{
    const cell = node('td',''); cell.append(node('strong',primary),node('small',secondary)); return cell;
  };
  for (const row of rows) {
    const tr = node('tr','');
    tr.append(partCell(row.product,row.centerName),partCell(row.code,row.name),
      node('td',fmt.format(row.required)+' EA','number'),node('td',fmt.format(row.shortage)+' EA','number arrival-demo-shortage'),node('td',row.supplier));
    const statement = node('td','');
    const known = Number.isFinite(row.statement);
    statement.append(node('span',known?'발행 확인':'미확인',known?'arrival-demo-confirmed':'arrival-demo-unconfirmed'));
    statement.append(node('small',known?'당일 명세서 수량 '+fmt.format(row.statement)+' EA':'당일 명세서 확인 필요'));
    if (known && row.statement<row.shortage) statement.append(node('small','부족수량보다 '+fmt.format(row.shortage-row.statement)+' EA 적음','arrival-demo-remaining'));
    const arrival = node('td','','arrival-demo-time');
    const time = known && row.timeKey ? arrivalDemoTimes[row.timeKey] : null;
    if (time) {
      const [hour,minute] = time.split(':').map(Number);
      arrival.append(node('strong',(hour<12?'오전 ':'오후 ')+(hour%12 || 12)+':'+String(minute).padStart(2,'0')+'경'),node('small','업체별 평소 입고시간 기준'));
    } else {
      arrival.classList.add('arrival-demo-time-unknown');
      arrival.append(node('strong',known?'시간 미설정':'입고 판단 보류'),node('small',known?'업체별 시간 설정 필요':'당일 명세서 미확인'));
    }
    tr.append(statement,arrival); output.append(tr);
  }
  if (!rows.length) { const tr=output.insertRow(); const td=tr.insertCell(); td.colSpan=7; td.textContent='이 조건에 해당하는 예시 품목이 없습니다. 전체 워크센터를 선택하고 검색어를 지우면 예시 3건을 볼 수 있습니다.'; }
}
function selectComponentView(arrival) {
  const demo=arrival===true;const live=arrival==='live';const saved=!demo && !live;
  byId('component-arrival-demo').hidden = !demo;
  byId('component-arrival-live').hidden = !live;
  byId('component-stock-status').hidden = !saved;
  byId('component-stock-rows').hidden = !saved;
  byId('component-view-live').setAttribute('aria-pressed',String(live));
  byId('component-view-saved').setAttribute('aria-pressed',String(saved));
  byId('component-view-arrival').setAttribute('aria-pressed',String(demo));
  if (demo) renderArrivalDemo();
  if (live) renderLiveArrival();
}
byId('component-view-live').addEventListener('click',()=>selectComponentView('live'));
byId('component-view-saved').addEventListener('click',()=>selectComponentView(false));
byId('component-view-arrival').addEventListener('click',()=>selectComponentView(true));
byId('arrival-demo-apply').addEventListener('click',()=>{
  for (const key of ['a','b']) if (!byId('arrival-demo-time-'+key).reportValidity()) return;
  for (const key of ['a','b']) arrivalDemoTimes[key] = byId('arrival-demo-time-'+key).value;
  renderArrivalDemo();
  byId('arrival-demo-setting-status').textContent='예시 화면에만 반영했습니다. 새로고침하면 초기 시간으로 돌아갑니다.';
});
for (const id of ['component-stock-center','component-stock-shortages']) byId(id).addEventListener('change',renderArrivalDemo);
byId('component-stock-item').addEventListener('input',renderArrivalDemo);
selectComponentView(false);

function renderComponentStock() {
  renderLiveArrival();
  const status = byId('component-stock-status');
  const output = byId('component-stock-rows');
  output.replaceChildren();
  if (!componentStockResult) {
    status.textContent = '외주품 재고 조회 중';
    return;
  }
  const {day,rows,savedAt,error,supplierSavedAt,supplierError} = componentStockResult;
  const query = byId('component-stock-item').value.trim().toUpperCase();
  const selectedCenter = byId('component-stock-center').value;
  const shortageOnly = byId('component-stock-shortages').checked;
  const unknown = rows.filter(row=>!Number.isFinite(row.shortage)).length;
  status.textContent = [
    '계획 기준일 '+day,
    savedAt ? 'ERP 재고 저장 '+dateTime.format(new Date(savedAt)) : '저장된 ERP 조회 자료 없음',
    supplierSavedAt ? '협력사별 현재고 저장 '+dateTime.format(new Date(supplierSavedAt)) : '협력사별 현재고 수집 대기',
    '공용 외주품의 필요·부족수량은 전체 워크센터 기준',
    supplierError,
    unknown ? '부족 판정 미확인 '+fmt.format(unknown)+'건' : '',
    error
  ].filter(Boolean).join(' · ');
  const visible = rows.flatMap(row=>{
    const products = row.products.filter(product=>!selectedCenter || product.centers.includes(selectedCenter));
    if (!products.length || (shortageOnly && !(row.shortage>0))) return [];
    const matches = !query || [row.code,row.name].some(value=>value?.toUpperCase().includes(query));
    const matchingProducts = matches ? products : products.filter(product=>product.code.toUpperCase().includes(query));
    return matchingProducts.length ? [{row,products:matchingProducts}] : [];
  });
  if (!visible.length) {
    output.append(node('p',shortageOnly ? '표시할 확인된 부족 품목이 없습니다.' : '표시할 외주품 재고 내역이 없습니다.','empty'));
    return;
  }
  const wrap = node('div','','table-wrap component-stock-table');
  const table = node('table','');
  const head = table.createTHead().insertRow();
  for (const label of ['외주품번','외주품명','단위','제품품번·생산계획','필요수량',
    '협력사별 현재고','생산라인 재고','원자재창고 재고','합계재고','부족수량']) {
    const cell = node('th',label);
    cell.scope = 'col';
    head.append(cell);
  }
  const groups = new Map();
  for (const entry of visible) {
    const centers = new Set(entry.row.products.flatMap(product=>product.centers));
    const label = selectedCenter || (centers.size>1 ? '공용 외주품' : [...centers][0] ?? '워크센터 미분류');
    if (!groups.has(label)) groups.set(label,[]);
    groups.get(label).push(entry);
  }
  for (const [label,entries] of [...groups].sort(([a],[b])=>a.localeCompare(b,'ko'))) {
    const body = table.createTBody();
    const heading = node('th',label+' · '+fmt.format(entries.length)+'개 품번','component-center-heading');
    heading.scope = 'rowgroup';
    heading.colSpan = head.cells.length;
    body.insertRow().append(heading);
    for (const {row,products:matchedProducts} of entries) {
      const tr = body.insertRow();
      for (const value of [row.code,row.name,row.unit]) tr.insertCell().textContent = value;
      const products = tr.insertCell();
      const details = node('details','','component-product-details');
      const codes = [...new Set(matchedProducts.map(product=>product.code))];
      const summary = node('summary','제품 '+fmt.format(codes.length)+'개');
      if (row.shortage>0) {
        const linked = node('div','','component-shortage-products');
        linked.setAttribute('aria-label','부족 외주품 사용 제품품번');
        for (const code of codes) linked.append(node('strong',code));
        products.append(linked);
        summary.textContent = '생산계획 상세';
      }
      details.append(summary);
      for (const product of matchedProducts) {
        const centers = label==='공용 외주품' ? product.centers : [];
        details.append(node('div',[product.code,...centers,componentQuantity(product.planned)+' '+product.unit,
          'BOM '+componentQuantity(product.usage)].join(' · ')));
      }
      products.append(details);
      tr.append(node('td',componentQuantity(row.required),'number'));
      const supplierCell = tr.insertCell();
      const suppliers = row.suppliers ?? [];
      for (const stock of suppliers) {
        supplierCell.append(node('div',stock.supplier+' · '+componentQuantity(stock.quantity)+' '+row.unit));
        if (!row.supplierMatch) for (const warehouse of stock.otherWarehouses ?? []) {
          if (warehouse.quantity===0 && !/예산|면천/.test(warehouse.name)) continue;
          supplierCell.append(node('small','협력사 조회 '+warehouse.name+' '+componentQuantity(warehouse.quantity)+' '+row.unit,
            'component-stock-breakdown'));
        }
      }
      supplierCell.append(node('small',suppliers.length ?
        (row.supplierMatch ? '기존 합계와 창고별 수량 일치' : row.verifiedStock ? '생산라인·원자재창고 수량으로 부족 여부 확인' : '합계 대조 미확인 · 추가 합산 보류') :
        (supplierSavedAt ? '일치하는 조회 내역 없음' : '미확인')));
      const supplierTotal = suppliers.length===1 ? suppliers[0].quantity : null;
      if (Number.isFinite(supplierTotal) && Number.isFinite(row.total) && Math.abs(row.total-supplierTotal)>=0.005) {
        const gap = supplierTotal-row.total;
        supplierCell.append(node('small','ERP 합계보다 '+componentQuantity(Math.abs(gap))+' '+row.unit+
          (gap<0 ? ' 적음' : ' 많음'),'component-stock-breakdown'));
      }
      const matchingSupplier = row.supplierMatch && suppliers.length===1 ? suppliers[0] : null;
      const raw = row.raw ?? matchingSupplier?.raw;
      for (const value of [row.line ?? row.verifiedStock?.line,raw]) tr.append(node('td',componentQuantity(value),'number'));
      const total = node('td',componentQuantity(row.total),'number');
      if (row.verifiedStock) {
        total.append(node('small','생산라인 + 원자재 확인분 '+componentQuantity(row.verifiedStock.quantity)+' '+row.unit,
          'component-stock-breakdown'));
      }
      const warehouses = new Map((matchingSupplier?.otherWarehouses ?? []).map(warehouse=>[warehouse.name,warehouse.quantity]));
      for (const warehouse of row.otherWarehouses ?? []) warehouses.set(warehouse.name,warehouse.quantity);
      if (warehouses.size && Number.isFinite(row.total) && Number.isFinite(row.line)) {
        const other = [...warehouses.values()].reduce((sum,quantity)=>sum+quantity,0);
        if (Math.abs(row.line+(raw ?? 0)+other-row.total)<0.005) {
          for (const [name,quantity] of warehouses) {
            if (quantity===0 && !/예산|면천/.test(name)) continue;
            total.append(node('small',name+' '+componentQuantity(quantity)+' '+row.unit+' 포함','component-stock-breakdown'));
          }
        }
      } else if (matchingSupplier && Number.isFinite(row.total) && Number.isFinite(row.line) && Number.isFinite(raw)) {
        const other = row.total-row.line-raw;
        if (other>0) total.append(node('small','기타 창고 '+componentQuantity(other)+' '+row.unit+' 포함','component-stock-breakdown'));
      }
      const audit = row.warehouseAudit;
      if (audit?.warehouses.length) {
        const details = node('details','','component-warehouse-audit');
        details.append(node('summary','ERP 창고별 수불집계'));
        const list = node('ul','');
        for (const warehouse of audit.warehouses) {
          const label = [warehouse.warehouseName,warehouse.warehouse].filter(Boolean).join(' · ');
          list.append(node('li',label+' '+componentQuantity(warehouse.quantity)+' '+row.unit));
        }
        const difference = Number.isFinite(row.total) ? audit.total-row.total : null;
        details.append(list,node('small','수불집계 합계 '+componentQuantity(audit.total)+' '+row.unit+
          (difference===null ? '' : Math.abs(difference)<0.005 ? ' · ERP 합계와 일치' :
            ' · ERP 합계와 '+componentQuantity(Math.abs(difference))+' '+row.unit+' 차이')));
        total.append(details);
      }
      tr.append(total,node('td',componentQuantity(row.shortage),'number'+(row.shortage>0 ? ' has-shortage' : '')));
    }
  }
  wrap.append(table);
  output.append(wrap);
}

byId('component-stock-details').addEventListener('click',()=>{
  byId('component-stock-dialog').showModal();
  void loadComponentStock(byId('erp-day').value);
});
byId('component-stock-item').addEventListener('input',renderComponentStock);
byId('component-stock-center').addEventListener('change',renderComponentStock);
byId('component-stock-shortages').addEventListener('change',renderComponentStock);
byId('attainment-details').addEventListener('click',()=>byId('attainment-dialog').showModal());
byId('defect-details').addEventListener('click',()=>byId('defect-dialog').showModal());
byId('stock-target-details').addEventListener('click',()=>{
  byId('stock-target-day').value = byId('erp-day').value;
  byId('stock-target-filter').value = 'all';
  byId('stock-target-dialog').showModal();
  void loadStockTargets(true);
});
byId('stock-target-day').addEventListener('change',()=>void loadStockTargets());
for (const id of ['stock-target-center','stock-target-filter']) byId(id).addEventListener('change',renderStockTargets);
byId('productivity-details').addEventListener('click',()=>{
  byId('productivity-from').value ||= byId('from').value;
  byId('productivity-to').value ||= byId('to').value;
  byId('productivity-dialog').showModal();
  void loadProductivity();
});
for (const id of ['productivity-from','productivity-to','productivity-center']) {
  byId(id).addEventListener('change',()=>void loadProductivity());
}
for (const button of document.querySelectorAll('[data-summary]')) {
  button.addEventListener('click',()=>{
    const key = button.dataset.summary;
    const basis = byId(key==='production' ? 'basis' : key+'-basis');
    const title = button.closest('article').querySelector('h2').textContent;
    showMetricDetails(title,byId(key).textContent,basis.textContent);
  });
}
byId('metric').addEventListener('change',() => void load());
byId('center').addEventListener('change',() => void load());
byId('erp-day').addEventListener('change',event => {
  renderDayContext(event.target.value);
  if (!event.target.value) return;
  void load();
});
for (const id of ['from','to']) byId(id).addEventListener('change',()=>void load());
byId('filters').addEventListener('submit',event => {
  event.preventDefault();
  void load();
});
byId('login').addEventListener('click',() => void action('login'));
byId('refresh').addEventListener('click',() => void action('refresh'));
const sharedUpdate = byId('shared-update');
void teamFetch('/api/shared-update').then(response=>response.ok ? response.json() : {})
  .then(({available})=>{sharedUpdate.hidden = !available;}).catch(()=>{});
sharedUpdate.addEventListener('click',async ()=>{
  if (activeAction) return;
  activeAction = 'shared-update';
  const status = byId('shared-update-status');
  const controls = [sharedUpdate,byId('login'),byId('refresh')];
  for (const button of controls) button.disabled = true;
  sharedUpdate.textContent = '공유폴더 업데이트 중…';
  status.hidden = false;
  status.textContent = '공유폴더에 게시할 자료를 준비하고 있습니다.';
  try {
    const response = await teamFetch('/api/shared-update',{method:'POST',headers:{'X-Dashboard-Action':'1'}});
    const result = await response.json();
    status.textContent = result.message;
    status.dataset.error = String(!response.ok);
  } catch {
    status.textContent = '공유폴더 업데이트 요청을 완료하지 못했습니다.';
    status.dataset.error = 'true';
  } finally {
    sharedUpdate.textContent = '공유폴더 업데이트';
    for (const button of controls) button.disabled = false;
    activeAction = null;
  }
});
const detailScroll = byId('detail-scroll');
// Align the outline with the content box, excluding scrollbars and the spacing beside them.
new ResizeObserver(([{contentRect}])=>{
  const frame = detailScroll.parentElement;
  frame.style.setProperty('--table-right',(detailScroll.offsetWidth-contentRect.width)+'px');
  frame.style.setProperty('--table-bottom',(detailScroll.offsetHeight-detailScroll.clientHeight)+'px');
}).observe(detailScroll);
let drag;
detailScroll.addEventListener('pointerdown',event => {
  if (event.pointerType !== 'mouse' || event.button !== 0 || event.target.closest('button') || !event.target.closest('tbody td,tfoot td')) return;
  drag = {id:event.pointerId,x:event.clientX,y:event.clientY,left:detailScroll.scrollLeft,top:detailScroll.scrollTop};
});
detailScroll.addEventListener('pointermove',event => {
  if (!drag || drag.id !== event.pointerId) return;
  const dx = event.clientX-drag.x;
  const dy = event.clientY-drag.y;
  if (!drag.moving && Math.hypot(dx,dy)<5) return;
  if (!drag.moving) {
    drag.moving = true;
    window.getSelection()?.removeAllRanges();
    detailScroll.setPointerCapture(event.pointerId);
    detailScroll.classList.add('dragging');
  }
  event.preventDefault();
  detailScroll.scrollLeft = drag.left-dx;
  detailScroll.scrollTop = drag.top-dy;
});
const stopDrag = event => {
  if (drag?.id !== event.pointerId) return;
  drag = undefined;
  detailScroll.classList.remove('dragging');
};
window.addEventListener('pointerup',stopDrag);
detailScroll.addEventListener('pointercancel',stopDrag);
detailScroll.addEventListener('lostpointercapture',stopDrag);
const monthlyDialog = byId('monthly-dialog');
const monthlyMonth = byId('monthly-month');
const monthlyCenter = byId('monthly-center');
const monthlyTabs = [...monthlyDialog.querySelectorAll('[role="tab"]')];
function selectMonthlyTab(selected) {
  for (const tab of monthlyTabs) {
    const active = tab===selected;
    tab.setAttribute('aria-selected',String(active));
    tab.tabIndex = active ? 0 : -1;
    byId(tab.getAttribute('aria-controls')).hidden = !active;
  }
  monthlyDialog.querySelector('.detail-body').scrollTop = 0;
}
for (const [index,tab] of monthlyTabs.entries()) {
  tab.addEventListener('click',()=>selectMonthlyTab(tab));
  tab.addEventListener('keydown',event=>{
    const next = {ArrowLeft:(index+monthlyTabs.length-1)%monthlyTabs.length,
      ArrowRight:(index+1)%monthlyTabs.length,Home:0,End:monthlyTabs.length-1}[event.key];
    if (next===undefined) return;
    event.preventDefault();
    selectMonthlyTab(monthlyTabs[next]);
    monthlyTabs[next].focus();
  });
}
let monthlyRequest = 0;
let monthlyAnalysisRequest = 0;
async function loadMonthlyAnalysis() {
  const request = ++monthlyAnalysisRequest;
  const content = byId('monthly-analysis-content');
  const downtimeResults = byId('monthly-downtime-results');
  const defectResults = byId('monthly-defect-results');
  const productivityResults = byId('monthly-productivity-results');
  const status = byId('monthly-analysis-status');
  const download = byId('monthly-pptx');
  for (const plot of content.querySelectorAll('.productivity-metric-chart')) trendObservers.get(plot)?.disconnect();
  for (const results of [downtimeResults,defectResults,productivityResults]) results.replaceChildren();
  download.removeAttribute('href');
  if (!monthlyMonth.validity.valid) {
    status.textContent = '분석 월을 선택하세요.';
    return;
  }
  status.textContent = '월간 생산성·비가동·불량 조회 중…';
  const params = new URLSearchParams({month:monthlyMonth.value,center:monthlyCenter.value});
  const url = '/api/monthly?'+params;
  try {
    const response = await teamFetch(url+'&view=analysis');
    const data = await response.json();
    if (request!==monthlyAnalysisRequest) return;
    if (!response.ok) throw new Error(data.message);
    monthlyCenter.replaceChildren(new Option('전체 워크센터',''),...data.centers.map(([code,label])=>new Option(label,code)));
    monthlyCenter.value = data.center;
    download.href = scopedPath(url+'&download=pptx');
    status.textContent = '';
    const summary = (value,unit) => Number.isFinite(value) ? productivityFormat.format(value)+' '+unit : '자료 없음';
    const maxByUnit = rows => {
      const maxima = new Map();
      for (const {unit,quantity} of rows) if (Number.isFinite(quantity) && quantity>0) {
        maxima.set(unit,Math.max(maxima.get(unit) ?? 0,quantity));
      }
      return maxima;
    };
    const addChart = (parent,label,field,unit,rows,center='',tone=field) => {
      const panel = node('section','','productivity-metric');
      panel.dataset.metric = tone;
      const plot = node('div','','productivity-metric-chart');
      panel.append(node('h3',label+' · '+unit),plot);
      parent.append(panel);
      renderDailyTrend(plot,rows.map(row=>({...row,unit})),data.from,data.to,center,label,field,productivityFormat,{calendar:true});
    };
    const addTypes = (parent,title,rows,byCenter=false) => {
      parent.append(node('h3',title));
      if (!rows.length) {
        parent.append(node('p','저장된 유형별 자료가 없습니다.','empty'));
        return;
      }
      const table = node('table');
      table.setAttribute('aria-label',title);
      const tr = table.createTHead().insertRow();
      const headings = byCenter ? ['워크센터','불량 내용','단위','합계'] : ['유형','단위','합계'];
      for (const label of headings) tr.append(node('th',label));
      const body = table.createTBody();
      const longest = byCenter ? 0 : Math.max(0,...rows.map(row=>row.quantity));
      const highestDefects = byCenter ? maxByUnit(rows) : null;
      for (const {workCenter,name,unit,quantity,records} of rows) {
        const row = body.insertRow();
        const highest = longest>0 && quantity===longest;
        row.classList.toggle('monthly-downtime-highest',highest);
        if (byCenter) row.insertCell().textContent = workCenter;
        const type = row.insertCell();
        if (records) {
          const details = node('details','','monthly-downtime-type-details');
          details.append(node('summary',name+' · 상세 '+records.length+'건'+(highest ? ' · 최다 비가동' : '')));
          if (records.length) {
            const byDay = new Map();
            for (const record of records) {
              if (!byDay.has(record.day)) byDay.set(record.day,[]);
              byDay.get(record.day).push(record);
            }
            for (const [day,entries] of [...byDay].sort(([a],[b])=>a.localeCompare(b))) {
              const group = node('section','','monthly-downtime-day');
              const subtotal = entries.reduce((sum,record)=>sum+record.quantity,0);
              group.append(node('h4',day+' · '+entries.length+'건 · 소계 '+summary(subtotal,unit)));
              const list = node('ul','');
              for (const record of entries) {
                const item = node('li','');
                item.append(node('strong',summary(record.quantity,unit)),
                  node('span',record.memo || (/^lot\s*교환$/i.test(name.trim()) ? 'LOT교환' : 'ERP 상세 내용 미등록')));
                list.append(item);
              }
              group.append(list);
              details.append(group);
            }
          } else {
            details.append(node('p','저장된 비가동 상세 기록이 없습니다.','empty'));
          }
          type.append(details);
        } else {
          type.textContent = name;
        }
        row.insertCell().textContent = unit;
        const total = row.insertCell();
        total.textContent = productivityFormat.format(quantity);
        if (highestDefects?.get(unit)===quantity && quantity>0) total.classList.add('monthly-defect-highest');
      }
      const wrap = node('div','','monthly-table monthly-types');
      wrap.append(table);
      parent.append(wrap);
    };
    const addCenter = (parent,center,total,kind) => {
      const details = node('details','','gap-detail monthly-'+kind+'-center');
      details.name = 'monthly-'+kind;
      details.open = Boolean(data.center);
      const heading = node('summary','','monthly-center-summary');
      heading.append(node('span',center),node('strong',total));
      details.append(heading);
      parent.append(details);
      return details;
    };
    const scope = data.centers.find(([code])=>code===data.center)?.[1] ?? '전체 워크센터';
    const addMonthlyTotal = (parent,label,total,kind) => {
      const banner = node('div','','monthly-total monthly-total-'+kind);
      const title = node('div','');
      title.append(node('h3',label),node('span',scope));
      banner.append(title,node('strong',total,'monthly-total-value'));
      parent.append(banner);
    };
    addMonthlyTotal(downtimeResults,'월 비가동시간 총합계',summary(data.downtimeTotal,'분'),'downtime');
    downtimeResults.append(node('h3','워크센터별 월 비가동시간 합계'));
    if (!data.downtimeByCenter.length) downtimeResults.append(node('p','저장된 워크센터별 비가동 실적등록 자료가 없습니다.','empty'));
    const rankedDowntime = [...data.downtimeByCenter].sort((a,b)=>b.total-a.total || a.workCenter.localeCompare(b.workCenter,'ko'));
    const topTimes = [...new Set(rankedDowntime.map(({total})=>total).filter(total=>total>0))].slice(0,3);
    for (const {workCenter,rows,total} of rankedDowntime) {
      const details = addCenter(downtimeResults,workCenter,summary(total,'분'),'downtime');
      const rank = data.center ? 0 : topTimes.indexOf(total)+1;
      if (rank) {
        const heading = details.querySelector('summary');
        heading.dataset.rank = rank;
        heading.prepend(node('span',rank+'위','monthly-center-rank'));
      }
      addChart(details,'일별 비가동시간','quantity','분',rows,workCenter,'downtimeMinutes');
    }
    if (data.center) addTypes(downtimeResults,'비가동 유형별 시간합계 · 비가동 실적등록 '+summary(data.registeredTotal,'분'),data.downtimeTypes);
    const defectTotal = Object.entries(data.defectTotals).map(([unit,quantity])=>summary(quantity,unit)).join(' / ') ||
      (data.defectDays ? '등록 수량 0' : '자료 없음');
    addMonthlyTotal(defectResults,'월 불량수량 총합계',defectTotal,'defect');
    if (data.defectDays) defectResults.append(node('p','불량 조회가 저장된 '+fmt.format(data.defectDays)+'일 기준 · 탑&앤드 불량 및 양산 Trial 제외','stock-range'));
    defectResults.append(node('h3','워크센터별 총불량수량'));
    const centerDefects = new Map();
    for (const row of data.defectRecords ?? []) {
      const center = row.workCenter || 'ERP 워크센터 미등록';
      if (!centerDefects.has(center)) centerDefects.set(center,[]);
      centerDefects.get(center).push(row);
    }
    if (!centerDefects.size) defectResults.append(node('p',data.defectDays ?
      '조회가 저장된 날짜에 집계 대상 불량이 없습니다.' : '이 달에 저장된 불량 조회 결과가 없습니다.','empty'));
    const defectGroups = [...centerDefects].map(([center,rows])=>{
      const amounts = new Map();
      for (const row of rows) {
        if (Number.isFinite(row.quantity)) amounts.set(row.unit,(amounts.get(row.unit) ?? 0)+row.quantity);
      }
      return {center,rows,amounts};
    });
    const units = Object.keys(data.defectTotals).sort();
    const defectRanks = new Map(units.map(unit=>[
      unit,[...new Set(defectGroups.map(({amounts})=>amounts.get(unit)).filter(quantity=>quantity>0))]
        .sort((a,b)=>b-a).slice(0,3)
    ]));
    defectGroups.sort((a,b)=>{
      for (const unit of units) {
        const difference = (b.amounts.get(unit) ?? 0)-(a.amounts.get(unit) ?? 0);
        if (difference) return difference;
      }
      return a.center.localeCompare(b.center,'ko');
    });
    for (const {center,rows,amounts} of defectGroups) {
      const totals = units.filter(unit=>amounts.has(unit)).map(unit=>({unit,quantity:amounts.get(unit)}));
      const total = totals.map(({unit,quantity})=>summary(quantity,unit)).join(' / ') || '자료 없음';
      const details = addCenter(defectResults,center,total,'defect');
      if (!data.center && totals.length) {
        const heading = details.querySelector('summary');
        if (units.length===1) {
          const rank = defectRanks.get(units[0]).indexOf(totals[0].quantity)+1;
          if (rank) {
            heading.dataset.rank = rank;
            heading.prepend(node('span',rank+'위','monthly-center-rank'));
          }
        } else {
          const totalLabel = heading.querySelector('strong');
          totalLabel.replaceChildren();
          for (const [index,{unit,quantity}] of totals.entries()) {
            if (index) totalLabel.append(' / ');
            const rank = defectRanks.get(unit).indexOf(quantity)+1;
            const value = node('span',(rank ? rank+'위 · ' : '')+summary(quantity,unit),'monthly-center-unit-rank');
            if (rank) value.dataset.rank = rank;
            totalLabel.append(value);
          }
        }
      }
      const wrap = node('div','','monthly-table');
      const table = node('table');
      table.setAttribute('aria-label',center+' 불량 상세');
      const header = table.createTHead().insertRow();
      for (const label of ['실적일','제품번호','품목명','불량 유형','불량 상세내용','불량수량']) {
        const cell = node('th',label);
        cell.scope = 'col';
        header.append(cell);
      }
      const body = table.createTBody();
      const highestRecord = maxByUnit(rows);
      for (const row of rows.sort((a,b)=>a.day.localeCompare(b.day))) {
        const tr = body.insertRow();
        for (const value of [row.day,row.code,row.name,row.type,row.content]) tr.insertCell().textContent = value || '—';
        tr.append(node('td',summary(row.quantity,row.unit),
          highestRecord.get(row.unit)===row.quantity ? 'number monthly-defect-highest' : 'number'));
      }
      wrap.append(table);
      details.append(wrap);
    }
    if (data.center && data.defectContents.length) addTypes(defectResults,'불량 내용별 합계',data.defectContents,true);
    productivityResults.append(node('h3','월 워크센터별 생산성 추이'));
    const centers = new Map();
    for (const row of data.productivity) {
      if (!centers.has(row.workCenter)) centers.set(row.workCenter,[]);
      centers.get(row.workCenter).push(row);
    }
    if (!centers.size) productivityResults.append(node('p','저장된 워크센터별 생산성 자료가 없습니다.','empty'));
    for (const [center,rows] of centers) {
      addChart(productivityResults,'총생산성','quantity','EA/HR',rows,center);
      addChart(productivityResults,'실생산성','actualProductivity','EA/HR',rows,center);
    }
  } catch (error) {
    if (request===monthlyAnalysisRequest) status.textContent = '자료 분석 조회 실패 · '+error.message;
  }
}
async function loadMonthlyHistory() {
  const request = ++monthlyRequest;
  const runs = byId('monthly-runs');
  runs.replaceChildren();
  if (!byId('monthly-history').open || !monthlyMonth.validity.valid) return;
  try {
    const response = await teamFetch('/api/monthly?'+new URLSearchParams({month:monthlyMonth.value}));
    const data = await response.json();
    if (request!==monthlyRequest) return;
    if (!response.ok) throw new Error(data.message);
    const labels = {ok:'완료',partial:'일부 완료',error:'실패',running:'종료 기록 없음'};
    const time = new Intl.DateTimeFormat('ko-KR',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Seoul'});
    for (const run of data.runs) runs.append(node('li',
      time.format(new Date(run.started))+' · 기준일 '+run.day+' · '+labels[run.status]+(run.message ? ' · '+run.message : '')));
    if (!data.runs.length) runs.append(node('li','이 달의 갱신별 기록이 없습니다.'));
  } catch (error) {
    if (request===monthlyRequest) runs.append(node('li','갱신 이력 조회 실패 · '+error.message));
  }
}
byId('monthly-history').addEventListener('toggle',loadMonthlyHistory);
byId('monthly-open').addEventListener('click',()=>{
  monthlyMonth.value ||= byId('erp-day').value.slice(0,7);
  selectMonthlyTab(byId('monthly-tab-productivity'));
  monthlyDialog.showModal();
  void loadMonthlyHistory();
  void loadMonthlyAnalysis();
});
monthlyMonth.addEventListener('change',()=>{
  monthlyCenter.value = '';
  void loadMonthlyHistory();
  void loadMonthlyAnalysis();
});
monthlyCenter.addEventListener('change',loadMonthlyAnalysis);

document.title = "하나로 모은 정보, 한눈에 보는 현장 · " + teamLabel(activeTeam);
byId('dashboard-team').textContent = activeTeam.factory+' · 생산'+activeTeam.number+'반';
byId('team-defect-title').querySelector('.soft-mint-heading').textContent = activeTeam.department+' 불량';
byId('defect-heading').textContent = activeTeam.department+' 불량 내역';
byId('defect-details').setAttribute('aria-label',activeTeam.department+' 불량 상세 보기');
for (const label of document.querySelectorAll('.team-department')) label.textContent = activeTeam.department;
const teamPicker = byId('dashboard-team-picker');
const factoryOptions = node('div','','dashboard-team-group');
const teamOptions = node('div','','dashboard-team-group');
teamOptions.id = 'dashboard-team-options';
teamOptions.setAttribute('role','group');
const factories = [...new Set(teams.map(team=>team.factory))];

function showFactory(factory) {
  for (const button of factoryOptions.children) {
    button.setAttribute('aria-pressed',String(button.textContent===factory));
  }
  teamOptions.setAttribute('aria-label',factory+' 생산반');
  teamOptions.replaceChildren(...teams.filter(team=>team.factory===factory).map(team=>{
    const link = node('a','생산'+team.number+'반');
    link.href = team===defaultTeam ? '/' : '/?team='+team.id;
    if (team===activeTeam) link.setAttribute('aria-current','page');
    return link;
  }));
}

for (const factory of factories) {
  const button = node('button',factory);
  button.type = 'button';
  button.setAttribute('aria-controls',teamOptions.id);
  button.addEventListener('click',()=>showFactory(factory));
  factoryOptions.append(button);
}
teamPicker.append(factoryOptions,teamOptions);
showFactory(activeTeam.factory);

// Local navigation only: opening or following a menu does not load ERP data.
{
  const drawer = byId('quick-nav');
  const toggle = byId('quick-nav-toggle');
  const links = [...drawer.querySelectorAll('nav a')];
  const targets = links.map(link=>document.getElementById(link.hash.slice(1)));
  const setOpen = open=>{
    drawer.dataset.expanded = String(open);
    toggle.setAttribute('aria-expanded',String(open));
    toggle.setAttribute('aria-label',open?'메뉴 접기':'메뉴 펼치기');
    toggle.title = open?'메뉴 접기':'메뉴 펼치기';
  };
  toggle.addEventListener('click',()=>setOpen(drawer.dataset.expanded!=='true'));
  drawer.addEventListener('keydown',event=>{
    if (event.key==='Escape') { event.preventDefault(); setOpen(false); toggle.focus({preventScroll:true}); }
  });
  links.forEach((link,index)=>link.addEventListener('click',event=>{
    event.preventDefault();
    targets[index]?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  }));
  let queued = false;
  const updateLocation = ()=>{
    queued = false;
    let active = 0;
    targets.forEach((target,index)=>{if (target && target.getBoundingClientRect().top<=110) active=index;});
    links.forEach((link,index)=>{
      if (index===active) link.setAttribute('aria-current','location');
      else link.removeAttribute('aria-current');
    });
  };
  window.addEventListener('scroll',()=>{if (!queued) {queued=true;requestAnimationFrame(updateLocation);}},{passive:true});
  updateLocation();
}

void load();
setInterval(() => {
  if (!activeAction && !byId('attainment-dialog').open) void load({background:true});
},30000);

// 보전 프로젝트/wooshin-downtime/Causes.cs — saved records, minutes, browser-only edits.
{
  const parts = [
    ["레이저","레이저","레이져","laser"],
    ["클램프 실린더","클램프실린더","클램핑실린더"],
    ["리프트 실린더","리프트실린더","리프팅실린더"],
    ["슬라이드 실린더","슬라이드실린더"],
    ["유압 실린더","유압실린더","유압씨린더"],
    ["에어 실린더","에어실린더","공압실린더","에어씨린더"],
    ["실린더","실린더","씨린더","시린더","cylinder"],
    ["유압 호스","유압호스","오일호스"],
    ["에어 호스","에어호스","공압호스","에어튜브"],
    ["냉각수 호스","냉각수호스","냉각호스"],
    ["호스","호스","hose"],
    ["유압 펌프","유압펌프","오일펌프"],
    ["냉각수 펌프","냉각수펌프","냉각펌프"],
    ["펌프","펌프","pump"],
    ["서보 모터","서보모터","서보모타","servomotor"],
    ["모터","모터","모타","motor"],
    ["근접 센서","근접센서","근접센사"],
    ["위치 센서","위치센서","위치센사"],
    ["압력 센서","압력센서","압력센사"],
    ["광전 센서","광전센서","포토센서","포토센사"],
    ["센서","센서","센사","쎈서","쎈사","sensor"],
    ["리미트 스위치","리미트스위치","리미트스윗치","리미트스위취"],
    ["스위치","스위치","스윗치"],
    ["솔레노이드 밸브","솔레노이드밸브","솔밸브","솔레노이드벨브"],
    ["밸브","밸브","벨브","valve"],
    ["베어링","베어링","베아링","bearing"],
    ["체인","체인","체인벨트","chain"],
    ["타이밍 벨트","타이밍벨트"],
    ["벨트","벨트","belt"],
    ["감속기","감속기"],
    ["기어","기어","gear"],
    ["인버터","인버터","인버타","inverter"],
    ["전선","전선"],
    ["케이블","케이블","cable"],
    ["용접 토치","용접토치","웰딩토치"],
    ["용접 팁","용접팁","웰딩팁"],
    ["토치","토치","torch"],
    ["팁","팁"],
    ["로봇","로봇","로보트","로보트","robot"],
    ["클램프","클램프","클램핑"],
    ["척","척","chuck"],
    ["컨베이어","컨베이어","콘베어","컨베어","콘베이어","conveyor"],
    ["금형","금형"],
    ["볼트","볼트","bolt"],
    ["너트","너트","nut"],
    ["스프링","스프링","spring"],
    ["필터","필터","휠터","filter"],
    ["씰","씰","실링","오일씰","오일실"],
    ["엔코더","엔코더","엔코다","encoder"],
    ["냉각기","냉각기","칠러","chiller"],
    ["컴프레서","컴프레서","콤프레서","콤프레샤","콤프레셔"]
  ];
  function terms(dictionary,text) {
    const found = dictionary.map(([name,...aliases])=>({name,aliases,hits:aliases.filter(a=>text.includes(a))}))
      .filter(t=>t.hits.length);
    return found.filter(t=>!found.some(u=>u!==t && t.hits.every(hit=>u.hits.some(h=>h.length>hit.length && h.includes(hit)))));
  }
  function causeLabel(memo) {
    const text=(memo??'').normalize('NFKC').toLowerCase().replace(/\s+/g,'');
    if(!text) return {key:'missing',name:'내용 미입력',excluded:true};
    const names=terms(parts,text).map(({name})=>name.match(/(실린더|호스|펌프|모터|센서|스위치|밸브|벨트|토치|팁)$/)?.[1]??name);
    const families=[...new Set(names)].sort();
    if(!families.length) return {key:'other',name:'기타 문제',excluded:true};
    return {key:families.join('|'),name:families.join('·')+(families.length>1?' 복합 문제':' 문제'),excluded:false};
  }
  const order=(a,b)=>b.minutes-a.minutes || b.count-a.count || (a.name<b.name?-1:a.name>b.name?1:0);
  const el=id=>byId('maintenance-'+id);
  const minutes=n=>fmt.format(n)+'분';
  const edits=new Map();
  let records=[],ranking=[],period='',scope='',coverage='',selected,editing,request=0;
  const byCount=(a,b)=>b.count-a.count || order(a,b);
  const causeOrder=(a,b)=>Number(a.excluded)-Number(b.excluded) || byCount(a,b);
  let overall=false, page=0, causes=[];
  function showRanking() {
    el('centers').setAttribute('aria-pressed',String(!overall));
    el('overall').setAttribute('aria-pressed',String(overall));
    const showChart=overall && ranking.length>0;
    el('ranking').hidden=showChart;
    el('analysis').hidden=!showChart;
    if(!showChart) return;
    grid('list',['순위','비가동 원인','횟수','누적 시간','상세'],causes.map((c,i)=>[
      c.excluded?'—':String(i+1),c.name,c.count+'회',minutes(c.minutes),actionButton('워크센터별 보기',()=>openCause(c))
    ]),[2,3]);
    renderChart();
  }
  el('centers').onclick=()=>{overall=false;showRanking()};
  el('overall').onclick=()=>{overall=true;showRanking()};

  function openCause(c) {
    const groups=ranking.map(g=>{
      const rows=g.rows.filter(r=>r.causeKey===c.key);
      return {name:g.name,rows,count:rows.length,minutes:rows.reduce((sum,r)=>sum+r.quantity,0)};
    }).filter(g=>g.count).sort(byCount);
    el('breakdown-title').textContent=c.name+' · '+c.count+'회 · '+minutes(c.minutes);
    function showRecords(group) {
      grid('by-record',['일자 · 시작','생산반','워크센터','비가동 내용','시간','상세'],group.rows.map(r=>[
        r.day+' '+(r.start??''),r.department,r.workCenter,r.memo||'내용 미입력',minutes(r.quantity),
        actionButton('기록 확인',()=>openCenter(group.name,[r]))
      ]),[4]);
      el('by-record').prepend(node('h3',group.name+' · 발생 기록'));
    }
    grid('by-center',['순위','워크센터','발생 횟수','누적 시간','상세'],groups.map((g,i)=>[
      String(i+1),g.name,g.count+'회',minutes(g.minutes),actionButton('기록 보기',()=>showRecords(g))
    ]),[2,3]);
    showRecords(groups[0]);
    el('breakdown').showModal();
  }
  function renderChart() {
    const eligible=causes.filter(c=>!c.excluded);
    const chart=el('chart');
    chart.replaceChildren(node('h3','원인별 점유율 · 발생 횟수 기준'));
    const pages=[];
    for(let i=0;i<eligible.length;) {
      const end=eligible.length-i>13?i+10:eligible.length;
      pages.push({start:i,items:eligible.slice(i,end)});
      i=end;
    }
    const excluded=records.length-eligible.reduce((sum,c)=>sum+c.count,0);
    if(!pages.length) {
      chart.append(node('p','분류 가능한 부품 키워드가 없습니다. 기타 문제와 내용 미입력은 표에서 확인하세요.','empty'));
      return;
    }
    page=Math.min(page,pages.length-1);
    const {items,start}=pages[page];
    const total=items.reduce((sum,c)=>sum+c.count,0);
    if(pages.length>1) {
      const controls=node('div','','cause-switch');
      pages.forEach((p,i)=>{
        const button=actionButton((p.start+1)+'~'+(p.start+p.items.length)+'위',()=>{
          page=i;renderChart();chart.querySelector('[aria-pressed=true]').focus({preventScroll:true});
        });
        button.setAttribute('aria-pressed',String(page===i));
        controls.append(button);
      });
      chart.append(controls);
    }
    const plot=node('div','','cause-plot'),legend=node('div','','cause-legend');
    const canvas=node('canvas','');
    canvas.width=560;canvas.height=490;
    canvas.setAttribute('aria-hidden','true');
    const ctx=canvas.getContext('2d');
    ctx.scale(2,2);
    const colors=['#106b71','#de8440','#537cca','#a34e70','#55a894','#7662ae','#c05e45','#467b9d','#948038','#4897aa','#955381','#629446','#595c8a'];
    for(let depth=10;depth>=0;depth--) {
      let angle=-Math.PI/2;
      items.forEach((c,i)=>{
        const end=angle+2*Math.PI*c.count/total;
        ctx.beginPath();
        ctx.ellipse(140,115+depth,131,104,0,angle,end);
        ctx.ellipse(140,115+depth,78,62,0,end,angle,true);
        ctx.closePath();
        ctx.fillStyle=colors[i];ctx.fill();
        if(depth){ctx.fillStyle='#00273544';ctx.fill()}
        else if(items.length>1){ctx.strokeStyle='white';ctx.lineWidth=1.6;ctx.stroke()}
        angle=end;
      });
    }
    ctx.textAlign='center';ctx.fillStyle='#304b59';ctx.font='700 17px sans-serif';
    ctx.fillText(pages.length>1?'선택 구간':'분류된 기록',140,109);
    ctx.fillStyle='#133e48';ctx.font='bold 29px sans-serif';ctx.fillText(fmt.format(total)+'회',140,140);
    items.forEach((c,i)=>{
      const button=actionButton('',()=>openCause(c));
      const dot=node('canvas','');dot.width=dot.height=12;
      const pen=dot.getContext('2d');pen.fillStyle=colors[i];pen.fillRect(0,0,12,12);
      button.append(dot,node('span',(start+i+1)+'. '+c.name),node('span',c.count+'회'),node('strong',(100*c.count/total).toFixed(1)+'%'));
      legend.append(button);
    });
    plot.append(canvas,legend);
    chart.append(plot,node('p','표시 구간 '+total+'회를 100%로 계산합니다. 기타 문제·내용 미입력 '+excluded+'건은 순위와 그래프에서 제외합니다.','cause-note'));
  }
  function summarize() {
    const centers=new Map();
    for(const original of records) {
      const row={...original,...edits.get(original.id)};
      const name=row.workCenter;
      if(!centers.has(name)) centers.set(name,{name,count:0,minutes:0,causes:new Map(),rows:[]});
      const group=centers.get(name),label=causeLabel(row.memo);
      if(!group.causes.has(label.key)) group.causes.set(label.key,{...label,count:0,minutes:0});
      const cause=group.causes.get(label.key);
      cause.count++; cause.minutes+=row.quantity;
      group.count++; group.minutes+=row.quantity;
      group.rows.push({...row,cause:label.name,causeKey:label.key,original});
    }
    ranking=[...centers.values()].sort(order);
    const combined=new Map();
    for(const group of ranking) {
      group.causes=[...group.causes.values()].sort(order);
      group.main=group.causes.find(c=>!c.excluded)?.name??'대표 원인 확인 불가';
      group.causes.sort(causeOrder);
      for(const c of group.causes) {
        const sum=combined.get(c.key);
        if(sum){sum.count+=c.count;sum.minutes+=c.minutes}
        else combined.set(c.key,{...c});
      }
    }
    causes=[...combined.values()].sort(causeOrder);
  }
  function grid(id,headers,rows,numeric) {
    const table=node('table',''),wrap=node('div','','maintenance-grid');
    const head=table.createTHead().insertRow(),body=table.createTBody();
    headers.forEach((label,i)=>head.append(node('th',label,numeric.includes(i)?'number':'')));
    for(const values of rows) {
      const tr=body.insertRow();
      values.forEach((value,i)=>{
        const cell=tr.insertCell();
        if(numeric.includes(i)) cell.className='number';
        cell.append(value);
      });
    }
    wrap.append(table);
    el(id).replaceChildren(wrap);
  }
  function actionButton(label,fn) {
    const button=node('button',label);
    button.type='button';
    button.addEventListener('click',fn);
    return button;
  }
  function render() {
    summarize();
    showRanking();
    const edited=records.filter(r=>edits.has(r.id)).length;
    const total=ranking.reduce((s,g)=>s+g.minutes,0);
    el('status').textContent=[scope,period,coverage,'고장·수리 '+records.length+'건',minutes(total),
      edited?'분석용 수정 '+edited+'건':''].filter(Boolean).join('  ·  ');
    el('csv').disabled=!ranking.length;
    if(!ranking.length) {
      el('ranking').replaceChildren(node('p','저장된 자료에서 분석할 고장·수리 기록을 찾지 못했습니다.','empty'));
      return;
    }
    grid('ranking',['순위','워크센터','누적 비가동시간','횟수','대표 원인','상세'],ranking.map((g,i)=>[
      String(i+1),g.name,minutes(g.minutes),g.count+'회',g.main,actionButton('비가동 확인',()=>openCenter(g.name))
    ]),[2,3]);
  }
  function openCenter(name,subset) {
    selected=name;
    el('edit').hidden=true;
    const g=ranking.find(group=>group.name===name);
    el('heading').textContent=name+(subset?' · 선택 기록':' · '+minutes(g.minutes)+' · '+g.count+'회');
    el('causes').hidden=!!subset;
    grid('causes',['원인별 요약','횟수','누적 시간'],g.causes.map(c=>[c.name,c.count+'회',minutes(c.minutes)]),[1,2]);
    grid('records',['일자 · 시작','비가동명','비가동 내용','시간','분류 원인','분석용'],(subset??g.rows).map(r=>[
      r.day+' '+(r.start??'')+' · '+r.department,r.name,(edits.has(r.id)?'[수정] ':'')+(r.memo||'—'),minutes(r.quantity),r.cause,
      actionButton('수정',()=>{
        editing=r.original;
        el('original').textContent='저장 원본 · '+(editing.memo||'내용 미입력')+' · '+minutes(editing.quantity);
        el('memo').value=r.memo??'';
        el('hours').value=r.quantity/60;
        el('edit').hidden=false;
        el('memo').focus();
      })
    ]),[3]);
    if(!el('dialog').open) el('dialog').showModal();
  }
  el('edit').onsubmit=e=>{
    e.preventDefault();
    const quantity=el('hours').valueAsNumber*60;
    if(!Number.isFinite(quantity)||quantity<0) return;
    edits.set(editing.id,{memo:el('memo').value,quantity});
    el('breakdown').close();render();openCenter(selected);
  };
  el('reset').onclick=()=>{edits.delete(editing.id);el('breakdown').close();render();openCenter(selected)};
  el('cancel').onclick=()=>{el('edit').hidden=true};
  el('csv').onclick=()=>{
    const lines=[['생산반','순위','워크센터','누적 시간(분)','횟수','대표 원인','일자','시작','종료','비가동명','내용','시간(분)','분류','분석용 수정']];
    ranking.forEach((g,i)=>g.rows.forEach(r=>lines.push([r.department,i+1,g.name,g.minutes,g.count,g.main,
      r.day,r.start,r.end,r.name,r.memo,r.quantity,r.cause,edits.has(r.id)?'수정':'원본'])));
    const quote=v=>'"'+String(v??'').replace(/^\s*[=+@-]/,"'$&").replaceAll('"','""')+'"';
    const link=node('a','');
    link.href=URL.createObjectURL(new Blob(['\ufeff',lines.map(row=>row.map(quote).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    link.download=scope+'-비가동원인-'+period+'.csv';
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),10000);
  };
  async function analyze() {
    const from=el('from').value,to=el('to').value,token=++request;
    page=0;ranking=[];causes=[];showRanking();
    el('ranking').replaceChildren();
    el('csv').disabled=true;
    if(!from||!to||from>to){el('status').textContent='시작일과 종료일을 확인하세요.';return}
    el('status').textContent='저장된 비가동 기록 확인 중…';
    try {
      const factory=el('scope').value==='factory';
      const selectedTeams=factory ? teams.filter(t=>t.factory===activeTeam.factory) : [activeTeam];
      const snapshots=await Promise.all(selectedTeams.map(async team=>{
        const response=await fetch('/api/productivity?'+new URLSearchParams({from,to,team:team.id}));
        if(!response.ok) throw Error();
        const {downtimeRows}=await response.json();
        return {team,downtimeRows};
      }));
      if(token!==request) return;
      const count=1+(Date.parse(to)-Date.parse(from))/86400000;
      const unique=new Map(),availability=[];
      let invalidRecords=0;
      for(const {team,downtimeRows} of snapshots) {
        const days=[...new Set(downtimeRows.map(row=>row.day))].sort();
        const label=factory ? team.number+'반 ' : '';
        availability.push(label+(days.length
          ? '저장 '+days.length+'/'+count+'일 ('+days[0]+' ~ '+days.at(-1)+') · 미저장 '+(count-days.length)+'일'
          : '저장 0/'+count+'일 · 요청 기간 자료 미저장'));
        // Keep repeated records within a team, counting identical shared-center copies once.
        const occurrences=new Map();
        for(const r of downtimeRows) {
          if(r.coverage || !/고장|수리/.test(r.name)) continue;
          if(!r.workCenter || !Number.isFinite(r.quantity)||r.quantity<0||r.unit!=='분') {
            invalidRecords++;
            continue;
          }
          const key=JSON.stringify([r.day,r.workCenter,r.start,r.end,r.name,r.memo,r.quantity]);
          const n=(occurrences.get(key)??0)+1;
          occurrences.set(key,n);
          const id=key+'#'+n;
          if(!unique.has(id)) unique.set(id,{...r,id,department:team.department});
        }
      }
      records=[...unique.values()];
      scope=factory ? activeTeam.factory+' 전체' : activeTeam.department;
      period=from+' ~ '+to;
      coverage=availability.join(' / ')+' · 저장된 고장·수리 기록 기준'+
        (invalidRecords ? ' · 시간 또는 워크센터 미확인 '+invalidRecords+'건 제외' : '');
      render();
    } catch {
      if(token===request) el('status').textContent='저장된 비가동 기록 또는 시간 단위를 확인할 수 없습니다.';
    }
  }
  let rangeTimer;
  const rangePath='/api/maintenance-range';
  async function rangeRequest(params) {
    const response=await teamFetch(rangePath+(params ? '?'+new URLSearchParams(params) : ''),params ? {
      method:'POST',headers:{'x-dashboard-action':'1'}
    } : undefined);
    const result=await response.json();
    if (!response.ok) throw Error(result.message || 'ERP 조회 상태를 확인할 수 없습니다.');
    return result;
  }
  function showRange(job) {
    clearTimeout(rangeTimer);
    const running=job.status==='running';
    el('erp').disabled=running;
    el('stop').hidden=!running;
    el('stop').disabled=Boolean(job.cancel);
    if (job.status==='idle') return;
    const labels={running:job.cancel?'중단 요청 · 현재 날짜 처리 중':'ERP 조회 중',ok:'ERP 조회 완료',
      partial:'ERP 조회 완료 · 일부 미확인',canceled:'ERP 조회 중단',error:'ERP 조회 중 오류'};
    el('progress').replaceChildren(node('span',[labels[job.status],job.done+'/'+job.total+'일·생산반 처리',
      job.saved+' 저장',(job.skipped ?? 0)+' 기존 자료 사용',job.unverified+' 미확인',job.current,job.message].filter(Boolean).join(' · ')));
    if (job.warnings?.length) {
      const detail=node('details','');
      detail.append(node('summary','미확인 내역 · 최대 10건'));
      for (const warning of job.warnings) detail.append(node('div',warning));
      el('progress').append(detail);
    }
    if (running) rangeTimer=setTimeout(()=>void pollRange(),1500);
    else void analyze();
  }
  async function pollRange() {
    try { showRange(await rangeRequest()); }
    catch { rangeTimer=setTimeout(()=>void pollRange(),3000); }
  }
  el('erp').onclick=async()=>{
    if (!el('filter').reportValidity()) return;
    el('erp').disabled=true;
    el('progress').textContent='ERP 조회 준비 중…';
    try { showRange(await rangeRequest({from:el('from').value,to:el('to').value,scope:el('scope').value})); }
    catch (error) {el('progress').textContent=error.message;el('erp').disabled=false;}
  };
  el('stop').onclick=async()=>{
    try {showRange(await rangeRequest({cancel:'1'}));}
    catch (error) {el('progress').textContent=error.message;}
  };
  void pollRange();
  el('scope').onchange=analyze;
  el('filter').onsubmit=e=>{e.preventDefault();void analyze()};
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
  el('from').value=previousCalendarDay(today);
  el('to').value=today;
  void analyze();
}
