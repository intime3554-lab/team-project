import {keepDefectRecord} from './defect-filter.mjs';
import {allocateEs100Stock,verifiedComponentStock} from './stock-adjustments.mjs';
import {productionUnits} from './production-units.mjs';
import http from 'node:http';
import { execFile,spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access,mkdir,readFile,writeFile,rename } from 'node:fs/promises';
import { join } from 'node:path';
import { Store, previousDay, aggregate, rowWorkCenters, workCenterCode, isCalendarDay } from './store.mjs';
import { collect, launch, erpPage } from './erp.mjs';
import { RefreshHistory, monthRange, monthlyDaily, monthlyAnalysis, dailyColumns, toCsv } from './monthly.mjs';
import { monthlyPowerPoint } from './monthly-ppt.mjs';

import {teams,defaultTeam,findTeam,teamLabel} from './team-scope.mjs';
import {withErpScope} from './erp-scope.mjs';
import {nextDayRequirements} from './delivery-balance.mjs';
import {collectPurchaseArrivals} from './purchase-arrivals.mjs';
import {collectDowntime} from './erp-metrics.mjs';

const base = import.meta.dirname;
const runtimeRoot = process.env.DANGJIN_DATA_DIR ?? join(process.env.LOCALAPPDATA ?? base,'DangjinProduction');
await mkdir(runtimeRoot,{recursive:true});
const port = Number(process.env.DANGJIN_PORT ?? '8766');
if (!Number.isInteger(port) || port<1 || port>65535) throw new Error('Invalid dashboard port');
const host = '127.0.0.1:'+port;
const origin = 'http://'+host;
const configPath = join(base,'erp.config.json');
const erpSetupMessage = '이 PC의 ERP 설정이 없습니다. 현황판 폴더에서 setup-erp.cmd를 실행하세요.';
const readJson = async path => JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
const publishSettings = join(process.env.LOCALAPPDATA ?? base,'DangjinDashboardPublication','settings.json');
const publishScript = join(base,'..','..','work','sync-portable-dashboard.ps1');
let publishing = false;
const sharedUpdateAvailable = async () => {
  if (process.platform!=='win32' || process.env.DANGJIN_PORTABLE_ROOT) return false;
  try {
    await Promise.all([access(publishSettings),access(publishScript)]);
    return true;
  } catch { return false; }
};

async function updateSharedDashboard() {
  if (!await sharedUpdateAvailable()) return {status:'unavailable',message:'이 PC에는 공유폴더 게시가 설정되어 있지 않습니다.'};
  if (publishing) return {status:'busy',message:'공유폴더 업데이트가 진행 중입니다.'};
  publishing = true;
  try {
    const {portableRoot} = await readJson(publishSettings);
    if (typeof portableRoot!=='string' || !portableRoot) throw new Error('Portable folder is not configured.');
    const engine = join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
    await new Promise((resolve,reject)=>{
      execFile(engine,['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',publishScript,
        '-PortableRoot',portableRoot,'-PublishShared'],{windowsHide:true,timeout:300000},(error)=>{
        if (error) reject(error);
        else resolve();
      });
    });
    return {status:'ok',message:'공유폴더에 최신 프로그램, 저장자료, 발표용 PPT를 반영했습니다.'};
  } catch (error) {
    console.error('Shared update failed:',error.message);
    return {status:'error',message:'공유폴더 업데이트에 실패했습니다. ERP 갱신이 끝난 뒤 공유 드라이브 연결을 확인하고 다시 시도하세요.'};
  } finally { publishing = false; }
}

let signedInContext;
let openingLogin = false;

const moveDay = (day, offset) => new Date(Date.parse(day)+offset*86400000).toISOString().slice(0,10);
const today = () => moveDay(previousDay(),1);
const profile = join(runtimeRoot,'chrome-profile');
const erpLock = new Store(join(runtimeRoot,'production.sqlite'));

function refreshWindowLayout(args) {
  if (process.platform !== 'win32') return Promise.resolve('');
  return new Promise(resolve=>{
    execFile('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',
      join(base,'refresh-windows.ps1'),...args],{windowsHide:true,timeout:12000},(error,stdout)=>{
      if (error) console.error('Refresh window layout:',error.message);
      resolve(error ? '' : stdout.trim());
    });
  });
}

async function getErpContext() {
  if (signedInContext) return signedInContext;
  const context = await launch(profile);
  signedInContext = context;
  context.once('close',()=>{
    if (signedInContext===context) signedInContext = undefined;
  });
  return context;
}

async function openErpLoginPage(context,url) {
  const page=await erpPage(context,url);
  await page.bringToFront();
  if (page.url()==='about:blank') {
    await page.goto(url,{waitUntil:'domcontentloaded',timeout:25000});
  }
  return page;
}

const assets = new Map([
    ['/',['index.html','text/html; charset=utf-8']],
    ['/ui.js',['ui.js','text/javascript; charset=utf-8']],
    ['/arrival-guide.mjs',['arrival-guide.mjs','text/javascript; charset=utf-8']],
    ['/team-scope.mjs',['team-scope.mjs','text/javascript; charset=utf-8']],
    ['/style.css',['style.css','text/css; charset=utf-8']],
    ['/wanted-sans.woff2',['wanted-sans.woff2','font/woff2']],
    ['/wooshin-logo.png',['wooshin-logo.png','image/png']],
    ['/wooshin-network.png',['wooshin-network.png','image/png']],
    ['/sorento-muffler.png',['sorento-muffler.png','image/png']],
    ['/workcenter-mascots.png',['workcenter-mascots.png','image/png']],
    ['/wooshin-walk.png',['wooshin-walk.png','image/png']],
    ['/wooshina-walk.png',['wooshina-walk.png','image/png']],
    ['/wooshin-hug.png',['wooshin-hug.png','image/png']]
  ]);
  const send = (res,code,body) => res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'}).end(JSON.stringify(body));


async function createDashboard(team) {
  const runtime = team===defaultTeam ? runtimeRoot : join(runtimeRoot,'teams',team.id);
  await mkdir(runtime,{recursive:true});
  const store = team===defaultTeam ? erpLock : new Store(join(runtime,'production.sqlite'),
    (day,rows)=>productionUnits(team.id,day,rows));
  const stockHistory = new Store(join(runtime,'historical-in-house-stock.sqlite'));
  const stockByCenterHistory = new Store(join(runtime,'historical-in-house-stock-by-center.sqlite'));
  const stockTargets = new Store(join(runtime,'warehouse-stock-targets.sqlite'));
  const componentStock = new Store(join(runtime,'component-stock.sqlite'));
  const supplierStock = new Store(join(runtime,'supplier-stock.sqlite'));
  const registeredProduction = new Store(join(runtime,'registered-production-by-center.sqlite'));
  const downtime = new Store(join(runtime,'production-downtime.sqlite'));
  const defects = new Store(join(runtime,'production-defects.sqlite'),
    (_day,rows)=>rows.filter(keepDefectRecord));
  const productivity = new Store(join(runtime,'work-center-productivity.sqlite'));
  const metrics = new Map([
    ['production',store],
    ['shipping',new Store(join(runtime,'delivery-plan.sqlite'))],
    ['inventory',new Store(join(runtime,'stock-with-opening.sqlite'))],
    ['planning',new Store(join(runtime,'daily-in-house-stock-requirements.sqlite'))]
  ]);
  const reportStores = new Map([...metrics,...Object.entries({stockHistory,stockByCenterHistory,stockTargets,componentStock,supplierStock,
    registeredProduction,downtime,defects,productivity})]);
  const history = new RefreshHistory(join(runtime,'refresh-history.sqlite'));

  const refreshPlanning = (day,session,batchToken) => refresh(moveDay(day,-1),day,session,batchToken);

  function stockComparison(day, {previousTargets = false} = {}) {
    const target = stockTargets.report(day,day);
    const key = row=>JSON.stringify([row.code,row.unit]);
    const targets = new Map(target.rows.map(row=>[key(row),row.quantity]));
    const items = new Map();
    for (const row of metrics.get('planning').report(day,day).rows) {
      items.set(key(row),{...row,centers:new Set(rowWorkCenters(row)),stocks:new Set()});
    }
    const live = registeredProduction.report(day,day).rows;
    const source = live.length ? live : stockByCenterHistory.report(day,day).rows;
    for (const row of source) {
      const item = items.get(key(row)) ?? {...row,centers:new Set(),stocks:new Set()};
      if (!item.direct) {item.direct=true;item.centers.clear();}
      for (const label of rowWorkCenters(row)) item.centers.add(label);
      if (Number.isFinite(row.openingStock)) item.stocks.add(row.openingStock);
      items.set(key(row),item);
    }
    const previous = new Map();
    if (previousTargets) {
      const missing = new Set([...items.keys()].filter(id=>!targets.has(id)));
      for (const date of stockTargets.snapshotDaysBefore(day)) {
        if (!missing.size) break;
        for (const row of stockTargets.report(date,date).rows) {
          const id = key(row);
          if (Number.isFinite(row.quantity) && missing.delete(id)) {
            previous.set(id,{day:date,quantity:row.quantity});
          }
        }
      }
    }
    const rows = [...items.values()].map(item=>{
      const actual = item.stocks.size>1 ? null : item.stocks.values().next().value ?? item.openingStock ?? null;
      const goal = targets.get(key(item)) ?? null;
      const ratio = Number.isFinite(actual) && goal>0 ? actual/goal : null;
      const status = !Number.isFinite(actual) || goal===null ? 'unknown' :
        ratio>=2 ? 'high' : actual<goal ? 'low' : goal===0 && actual>0 ? 'noGoal' : 'normal';
      return {code:item.code,name:item.name,unit:item.unit,centers:[...item.centers],actual,goal,ratio,status,previousGoal:previous.get(key(item)) ?? null};
    });
    return {day,rows,available:!!target.days.length,
      error:target.attempt?.day===day && target.attempt.status==='error' ? target.attempt.message : ''};
  }

  async function refresh(day = previousDay(),planningDay,session=signedInContext,batchToken) {
    const token = batchToken ?? process.pid + ':' + randomUUID();
    if (!batchToken && !erpLock.claim(token)) return {status:'busy',message:'갱신 또는 ERP 로그인 창이 이미 실행 중입니다.'};
    let placement;
    let manualContext;
    let completed = false;
    try {
      history.start(token,planningDay ?? day);
      const config = await readJson(configPath);
      store.attempt(day,new Date().toISOString(),'running','');
      let productionSaved = false;
      const metricErrors = [];
      let freshComponents;
      if(planningDay) {
        const destination=join(runtime,'purchase-delivery-checks.json');
        await writeFile(destination+'.tmp',JSON.stringify({day:planningDay,team:team.id,items:[],source:'구매납품품목조회'}),'utf8');
        await rename(destination+'.tmp',destination);
      }
      const context = session ?? await getErpContext();
      const queryPage=await erpPage(context,config.url);
      if (!batchToken) {
        manualContext = context;
        await queryPage.bringToFront();
        placement = await refreshWindowLayout(['-Profile',profile]);
      }
      const rows = await withErpScope(team,()=>collect(config,profile,day,{
        context,planningDay,
        plannedCenters:actualDay=>registeredProduction.report(actualDay,actualDay).rows
          .filter(row=>row.quantity>0).map(row=>row.workCenter),
        applyVerifiedOpening:(records,actualDay)=>metrics.get('inventory').applyVerifiedOpening(actualDay,records),
        onProduction(records,actualDay) {
          history.result(token,'production',actualDay,records);
          store.success(actualDay,records);
          productionSaved = true;
        },
        onMetric(metric,date,records,error,note) {
          if(metric==='componentStock' && date===planningDay && !error) freshComponents=records;
          const target = reportStores.get(metric);
          history.result(token,metric,date,records,error,note);
          if (error) {
            target.failure(date,error);
            metricErrors.push(metric);
          } else {
            target.success(date,records,note);
            if (note) metricErrors.push(metric);
          }
        }
      }));
      if(planningDay) {
        // Never query purchases using an older, failed component-stock snapshot.
        const arrivals=freshComponents
          ? await withErpScope(team,()=>collectPurchaseArrivals(queryPage,planningDay,freshComponents))
          : {day:planningDay,team:team.id,items:[],source:'구매납품품목조회'};
        const destination=join(runtime,'purchase-delivery-checks.json');
        await writeFile(destination+'.tmp',JSON.stringify(arrivals,null,2),'utf8');
        await rename(destination+'.tmp',destination);
        if(arrivals.items.some(item=>item.status==='error')) metricErrors.push('purchaseArrivals');
      }
      if (!productionSaved) {
        history.result(token,'production',day,rows);
        store.success(day,rows);
      }
      const result = metricErrors.length ? {status:'partial',count:rows.length,message:'일부 ERP 지표의 갱신에 실패했습니다.'}
        : {status:'ok',count:rows.length};
      history.finish(token,result.status,result.message);
      completed = true;
      return result;
    } catch (error) {
      const message = error.code === 'ENOENT' ? erpSetupMessage : error.message.split('\n')[0].slice(0,220);
      store.failure(day,message);
      if (planningDay) metrics.get('planning').failure(planningDay,message);
      history.finish(token,'error',message);
      return {status:'error',message};
    } finally {
      if (!batchToken) {
        try {
          if (completed) await manualContext?.close().catch(error=>console.error('ERP browser close:',error.message));
          if (placement) await refreshWindowLayout(['-Placement',placement]);
        } finally {
          erpLock.release(token);
        }
      }
    }
  }

  function planDowntimeDays(from,to) {
    const dailyCenters=new Map();
    const knownCenters=new Map();
    const sources=[store,registeredProduction,productivity,downtime];
    for (const source of sources) {
      for (const {day,workCenter} of source.report('0001-01-01','9999-12-31').rows) {
        if (!workCenter) continue;
        const code=workCenterCode(workCenter);
        knownCenters.set(code,workCenter);
        if (day<from || day>to || source===downtime) continue;
        if (!dailyCenters.has(day)) dailyCenters.set(day,new Map());
        dailyCenters.get(day).set(code,workCenter);
      }
    }
    return day=>{
      const previous=downtime.report(day,day).rows;
      const covered=new Set(previous.filter(row=>row.coverage && row.workCenter)
        .map(row=>workCenterCode(row.workCenter)));
      const expected=new Map(dailyCenters.get(day) ?? knownCenters);
      for (const row of previous) if (row.workCenter) expected.set(workCenterCode(row.workCenter),row.workCenter);
      return {previous, known:expected.size>0,
        centers:[...expected].filter(([code])=>!covered.has(code)).map(([,label])=>label)};
    };
  }

  async function refreshDowntimeDay(page,day,{previous,centers}) {
    return withErpScope(team,async()=>{
      const {rows,checked,failures}=await collectDowntime(page,day,centers);
      if (!checked.length) return {saved:false,message:failures[0] || '비가동 조회 실패'};
      const refreshed=new Set(checked.map(workCenterCode));
      const retained=previous.filter(row=>!row.workCenter || !refreshed.has(workCenterCode(row.workCenter)));
      downtime.success(day,[...retained,...rows,...checked.map(workCenter=>({workCenter,coverage:true}))],
        failures.length ? '일부 워크센터 조회 미확인 ('+failures.length+'곳)' : '');
      return {saved:true,message:failures.length ? '일부 워크센터 조회 미확인 ('+failures.length+'곳)' : ''};
    });
  }

  async function login() {
    if (openingLogin) return {status:'busy',message:'ERP 로그인 창을 여는 중입니다.'};

    const token = process.pid + ':' + randomUUID();
    if (!erpLock.claim(token)) return {status:'busy',message:'갱신이 실행 중입니다.'};
    openingLogin = true;
    let context;
    try {
      const config = await readJson(configPath);
      context = await getErpContext();
      await openErpLoginPage(context,config.url);
      return {status:'ok',message:'전용 Chrome에서 ERP에 로그인한 뒤 창을 열어 두세요.'};
    } catch (error) {
      await context?.close().catch(() => {});
      return {status:'error',message:error.code === 'ENOENT' ? erpSetupMessage : 'ERP 로그인 창을 열 수 없습니다. Chrome과 ERP 접속 상태를 확인하세요.'};
    } finally {
      openingLogin = false;
      erpLock.release(token);
    }
  }

  async function handle(req,res,url) {
    if (req.method === 'GET' && url.pathname === '/api/health') {
      return send(res,200,{service:'dangjin-integrated-dashboard',mode:process.env.DANGJIN_PORTABLE_ROOT ? 'portable' : 'local',
        instance:process.env.DANGJIN_PORTABLE_INSTANCE});
    }
    if (req.method === 'GET' && url.pathname === '/api/shared-update') {
      return send(res,200,{available:await sharedUpdateAvailable(),running:publishing});
    }
    if (req.method === 'POST' && url.pathname === '/api/shared-update') {
      if (req.headers.origin!==origin || req.headers['x-dashboard-action']!=='1') return send(res,403,{});
      const result = await updateSharedDashboard();
      return send(res,{ok:200,busy:409,unavailable:404,error:500}[result.status],result);
    }
    if (req.method === 'GET' && url.pathname === '/api/monthly') {
      const month = url.searchParams.get('month') ?? '';
      const range = monthRange(month);
      if (!range) return send(res,400,{message:'분석 월을 확인하세요.'});
      const {from,to} = range;
      const format = url.searchParams.get('download');
      if (format==='pptx' || url.searchParams.get('view')==='analysis') {
        const reports = Object.fromEntries(['productivity','downtime','defects']
          .map(key=>[key,reportStores.get(key).report(from,to)]));
        const analysis = monthlyAnalysis(reports,url.searchParams.get('center') ?? '');
        if (analysis.center && !analysis.centers.some(([code])=>code===analysis.center)) {
          return send(res,400,{message:'분석 월에 저장된 워크센터를 선택하세요.'});
        }
        if (format==='pptx') {
          const centerAnalyses = analysis.center ? [[analysis.centers.find(([code])=>code===analysis.center)[1],analysis]] :
            analysis.centers.map(([code,label])=>[label,monthlyAnalysis(reports,code)]);
          const deck = await monthlyPowerPoint(month,analysis,centerAnalyses,teamLabel(team));
          return res.writeHead(200,{
            'Content-Type':'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            'Content-Disposition':`attachment; filename="monthly-analysis-${month}${team===defaultTeam ? '' : '-'+team.id}.pptx"`
          }).end(deck);
        }
        return send(res,200,{from,to,...analysis});
      }
      if (format === 'history') {
        res.setHeader('Content-Disposition',`attachment; filename="refresh-history-${month}.json"`);
        return send(res,200,{month,runs:history.runs(from,to,true)});
      }
      const reports = Object.fromEntries([...reportStores].map(([key,source])=>[key,source.report(from,to)]));
      const daily = monthlyDaily(reports);
      if (format === 'summary' || format === 'detail') {
        const rows = Object.entries(reports).flatMap(([metric,report])=>report.rows.map(row=>({...row,dataset:metric})));
        const fields = ['dataset','day',...new Set(rows.flatMap(Object.keys).filter(key=>!['dataset','day'].includes(key)))];
        const csv = format === 'summary'
          ? toCsv(dailyColumns.map(([,label])=>label),daily.map(row=>dailyColumns.map(([key])=>row[key])))
          : toCsv(fields,rows.map(row=>fields.map(key=>row[key])));
        return res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8',
          'Content-Disposition':`attachment; filename="monthly-${format}-${month}.csv"`}).end(csv);
      }
      return send(res,200,{columns:dailyColumns,daily,runs:history.runs(from,to)});
    }
    if (req.method === 'GET' && url.pathname === '/api/stock-targets') {
      const day = url.searchParams.get('day');
      if (!day || !isCalendarDay(day)) return send(res,400,{message:'재고 비교 기준일을 확인하세요.'});
      const exact = stockComparison(day,{previousTargets:true});
      const hasStock = result=>result.rows.some(row=>Number.isFinite(row.actual));
      if (url.searchParams.get('fallback')==='latest' && !hasStock(exact)) {
        const candidates = [...new Set([metrics.get('planning'),registeredProduction,stockByCenterHistory]
          .flatMap(source=>source.snapshotDaysBefore(day)))].sort().reverse();
        for (const candidate of candidates) {
          const saved = stockComparison(candidate,{previousTargets:true});
          if (hasStock(saved)) return send(res,200,{...saved,requestedDay:day,requestedError:exact.error});
        }
      }
      return send(res,200,exact);
    }
    if (req.method === 'GET' && url.pathname === '/api/component-arrivals') {
      const day = url.searchParams.get('day');
      if (!isCalendarDay(day)) return send(res,400,{message:'입고안내 기준일을 확인하세요.'});
      try {
        const saved = await readJson(join(runtime,'purchase-delivery-checks.json'));
        return send(res,200,saved.day===day && saved.team===team.id ? saved : {day,team:team.id,items:[]});
      } catch (error) {
        if (error.code==='ENOENT') return send(res,200,{day,team:team.id,items:[]});
        return send(res,500,{message:'저장된 납품 조회 확인자료를 읽지 못했습니다.'});
      }
    }
    if (req.method === 'GET' && url.pathname === '/api/component-stock') {
      const day = url.searchParams.get('day');
      if (!isCalendarDay(day)) return send(res,400,{message:'계획 기준일을 확인하세요.'});
      const {rows,days,attempt} = componentStock.report(day,day);
      const supplierReport = supplierStock.report(day,day);
      const byItem = new Map();
      for (const stock of supplierReport.rows) {
        const key = JSON.stringify([stock.code,stock.unit]);
        if (!byItem.has(key)) byItem.set(key,[]);
        byItem.get(key).push(stock);
      }
      const compared = rows.map(row=>{
        const suppliers = byItem.get(JSON.stringify([row.code,row.unit])) ?? [];
        const matches = suppliers.length>0 && Number.isFinite(row.total) && suppliers.every(stock=>
          stock.quantity===row.total && Number.isFinite(stock.line) && stock.line===(row.line ?? 0) &&
          Number.isFinite(stock.raw) && stock.raw===(row.raw ?? 0));
        const verifiedStock = verifiedComponentStock(row,suppliers);
        return {...row,suppliers,supplierMatch:matches,verifiedStock,shortage:verifiedStock ? 0 : row.shortage};
      });
      return send(res,200,{day,rows:compared,savedAt:days[0]?.updated,supplierSavedAt:supplierReport.days[0]?.updated,
        supplierError:supplierReport.attempt?.day===day && supplierReport.attempt.status==='error' ? supplierReport.attempt.message : '',
        error:attempt?.day===day && attempt.status==='error' ? attempt.message : ''});
    }
    if (req.method === 'GET' && url.pathname === '/api/productivity') {
      const from = url.searchParams.get('from');
      const to = url.searchParams.get('to');
      if (!isCalendarDay(from) || !isCalendarDay(to) || from>to) return send(res,400,{message:'생산성 조회 기간을 확인하세요.'});
      const {rows,attempt} = productivity.report(from,to);
      const downtimeRows = downtime.report(from,to).rows;
      const centers = [...new Map(rows.map(row=>[workCenterCode(row.workCenter),row.workCenter]))]
        .sort(([a],[b])=>a.localeCompare(b,'ko'));
      return send(res,200,{rows,centers,downtimeRows,
        error:attempt?.status==='error' && attempt.day>=from && attempt.day<=to ? attempt.message : ''});
    }
    if (req.method === 'GET' && url.pathname === '/api/defects') {
      const day = url.searchParams.get('day');
      if (!day || !isCalendarDay(day)) return send(res,400,{message:'불량 실적일을 확인하세요.'});
      const {rows,days,attempt} = defects.report(day,day);
      const production = new Map();
      for (const row of store.report(day,day).rows) {
        if (!row.workCenter) continue;
        const key = workCenterCode(row.workCenter);
        if (!production.has(key)) production.set(key,[]);
        production.get(key).push(row);
      }
      const centerProduction = Object.fromEntries([...production].map(([center,records])=>[center,aggregate(records)]));
      return send(res,200,{rows,totals:aggregate(rows),centerProduction,available:!!days.length,
        error:attempt?.day===day && attempt.status==='error' ? attempt.message : ''});
    }
    if (req.method === 'GET' && url.pathname === '/api/production-gaps') {
      const day = url.searchParams.get('day');
      if (!day || !isCalendarDay(day)) return send(res,400,{message:'실적일을 확인하세요.'});
      const item = url.searchParams.get('item') ?? '';
      const center = url.searchParams.get('center') ?? '';
      const planned = metrics.get('planning').report(day,day,item);
      const detail = registeredProduction.report(day,day);
      const actual = store.report(day,day);
      const stopped = downtime.report(day,day);
      const key = (row,workCenter)=>JSON.stringify([row.code,row.unit,workCenter]);
      const actuals = new Map();
      for (const row of actual.rows) {
        const id = key(row,row.workCenter ? workCenterCode(row.workCenter) : '');
        actuals.set(id,(actuals.get(id)??0)+row.quantity);
      }
      const byItem = new Map(planned.rows.map(row=>[key(row,''),row]));
      const targets = new Map();
      const lines = detail.days.length ? detail.rows : planned.rows.flatMap(row=>
        row.workCenters?.length===1 ? [{...row,workCenter:row.workCenters[0],quantity:row.targetProduction}] : []);
      for (const row of lines) {
        if (row.quantity<=0) continue;
        const metadata = byItem.get(key(row,''));
        if (item && !metadata && ![row.code,row.name].join(' ').toLowerCase().includes(item.toLowerCase())) continue;
        const code = workCenterCode(row.workCenter);
        if (center && center!==code) continue;
        const id = key(row,code);
        const target = targets.get(id) ?? {code:row.code,model:metadata?.model ?? '미분류',
          name:metadata?.name ?? row.name,unit:row.unit,workCenter:row.workCenter,planned:0};
        target.planned+=row.quantity;
        targets.set(id,target);
      }
      const gaps = [];
      const comparisons = [];
      let unverified = 0;
      for (const [id,row] of targets) {
        const verified = actual.days.length > 0 && !actuals.has(key(row,''));
        const quantity = verified ? (actuals.get(id)??0) : null;
        comparisons.push({...row,actual:quantity});
        if (!verified) {unverified++;continue;}
        if (quantity<row.planned) gaps.push({...row,actual:quantity,shortage:row.planned-quantity});
      }
      const unmapped = detail.days.length ? 0 : planned.rows.filter(row=>row.targetProduction>0 &&
        row.workCenters?.length!==1 && (!center || row.workCenters?.some(label=>workCenterCode(label)===center))).length;
      const scopedStops = stopped.rows.filter(row=>!center || workCenterCode(row.workCenter)===center);
      return send(res,200,{day,gaps,comparisons,unverified,unmapped,hasPlan:!!(detail.days.length||planned.days.length),
        hasActual:!!actual.days.length,downtime:scopedStops.filter(row=>!row.coverage),
        downtimeAvailable:center ? !!scopedStops.length : !!stopped.days.length,
        downtimeError:stopped.attempt?.day===day ? stopped.attempt.message : ''});
    }
    if (req.method === 'GET' && assets.has(url.pathname)) {
      const [file,type] = assets.get(url.pathname);
      const bytes = await readFile(join(base,file));
      return res.writeHead(200,{'Content-Type':type}).end(bytes);
    }
    if (req.method === 'GET' && url.pathname === '/api/report') {
      const metric = url.searchParams.get('metric') || 'production';
      if (!metrics.has(metric)) return send(res,400,{message:'조회 지표를 확인하세요.'});
      const day = today();
      const from = url.searchParams.get('from') || new Date(Date.parse(day) - 13 * 86400000).toISOString().slice(0,10);
      const to = url.searchParams.get('to') || day;
      if (!isCalendarDay(from) || !isCalendarDay(to) || from > to) return send(res,400,{message:'날짜 범위를 확인하세요.'});
      const itemQuery = url.searchParams.get('item') ?? '';
      const shareEs100 = metric==='planning' && team===defaultTeam;
      const result = metrics.get(metric).report(from,to,shareEs100 ? '' : itemQuery);
      if (shareEs100) {
        allocateEs100Stock(result.rows);
        if (itemQuery) result.rows = result.rows.filter(row=>
          [row.code,row.name,row.model,...rowWorkCenters(row)].join(' ').toLocaleLowerCase().includes(itemQuery.toLocaleLowerCase()));
      }
      if (metric==='planning') {
        const registered = registeredProduction.report(from,to,itemQuery);
        const completed = new Set(result.days.map(row=>row.day));
        for (const snapshot of registered.days.filter(row=>!completed.has(row.day))) {
          const rows = registered.rows.filter(row=>row.day===snapshot.day);
          const prior = moveDay(snapshot.day,-1);
          const fallback = nextDayRequirements([],[],prior,rows).map(row=>({
            ...row,day:snapshot.day,production:null,delivery:null,targetDelivery:null,quantity:null
          }));
          result.rows.push(...fallback);
          result.days.push({...snapshot,count:fallback.length});
        }
      }
      const center = url.searchParams.get('center') ?? '';
      const choices = new Map();
      for (const row of result.rows) for (const label of rowWorkCenters(row)) choices.set(workCenterCode(label),label);
      const centerStock = [];
      if (metric==='planning') {
        const item = url.searchParams.get('item') ?? '';
        const records = new Map();
        const registered = registeredProduction.report(from,to,item).rows;
        const registeredDays = new Set(registered.filter(row=>workCenterCode(row.workCenter)===center).map(row=>row.day));
        const archived = stockByCenterHistory.report(from,to,item).rows;
        for (const row of [...registered,...archived]) {
          const code = workCenterCode(row.workCenter);
          choices.set(code,row.workCenter);
          if (center!==code || (row.openingSource==='ERP 사내재고 과거 조회' && registeredDays.has(row.day))) continue;
          const key = JSON.stringify([row.day,row.code,row.unit]);
          if (!records.has(key)) records.set(key,{row,amounts:new Set()});
          const entry = records.get(key);
          if (Number.isFinite(row.openingStock)) entry.amounts.add(row.openingStock);
        }
        for (const {row,amounts} of records.values()) {
          centerStock.push({...row,openingStock:amounts.size===1 ? [...amounts][0] : null});
        }
      }
      if (center) result.rows = result.rows.filter(row=>rowWorkCenters(row).some(label=>workCenterCode(label)===center));
      const workCenters = [...choices].sort(([a],[b])=>a.localeCompare(b,'ko'));
      const priorDay = metric==='planning' && from===to
        ? result.rows.find(row=>row.priorDay)?.priorDay : undefined;
      const summaries = {};
      for (const [key,target] of metrics) {
        const state = target.report('9999-12-31','9999-12-31');
        const requested = from === to;
        const shownDay = metric==='planning' && requested && key!=='planning' ? priorDay ?? moveDay(from,-1) : from;
        const period = requested ? target.report(shownDay,shownDay) : null;
        const latest = requested ? period.days[0] : state.latest;
        const shownRows = latest ? period?.rows ?? target.report(latest.day,latest.day).rows : [];
        summaries[key] = {
          latest,attempt:state.attempt,totals:aggregate(shownRows),
          uncalculated:shownRows.filter(row=>row.quantity===null).length,
          recovered:shownRows.filter(row=>row.openingSource==='창고별 재고조회').length
        };
      }
      const daily = result.days.map(({day}) => ({
        day, totals:aggregate(result.rows.filter(row => row.day === day))
      }));
      const historicalStockRows = metric==='planning' && !center
        ? stockHistory.report(from,to,url.searchParams.get('item') ?? '').rows : [];
      const targetStock = [];
      if (metric==='planning') {
        const {rows} = stockTargets.report(from,to,url.searchParams.get('item') ?? '');
        const comparisons = new Map();
        for (const row of rows) {
          if (center) {
            if (!comparisons.has(row.day)) {
              comparisons.set(row.day,new Set(stockComparison(row.day).rows
                .filter(item=>item.centers.some(label=>workCenterCode(label)===center))
                .map(item=>JSON.stringify([item.code,item.unit]))));
            }
            if (!comparisons.get(row.day).has(JSON.stringify([row.code,row.unit]))) continue;
          }
          targetStock.push({day:row.day,unit:row.unit,goal:row.quantity});
        }
      }
      return send(res,200,{...result,daily,totals:aggregate(result.rows),from,to,metric,summaries,
        workCenters,priorDay,historicalStockRows,centerStock,targetStock,defaultRefreshDay:day});
    }
    if (url.pathname==='/api/maintenance-range') {
      if (req.method==='GET') return send(res,200,maintenanceRange ?? {status:'idle'});
      if (req.method!=='POST' || req.headers.origin!==origin || req.headers['x-dashboard-action']!=='1') {
        return send(res,403,{});
      }
      if (url.searchParams.get('cancel')==='1') {
        if (maintenanceRange?.status==='running') maintenanceRange.cancel=true;
        return send(res,200,maintenanceRange ?? {status:'idle'});
      }
      const from=url.searchParams.get('from'),to=url.searchParams.get('to');
      if (!isCalendarDay(from) || !isCalendarDay(to) || from>to || to>today()) {
        return send(res,400,{message:'오늘까지의 올바른 ERP 조회 기간을 선택하세요.'});
      }
      const token=process.pid+':'+randomUUID();
      if (maintenanceRange?.status==='running' || !erpLock.claim(token)) {
        return send(res,409,{message:'ERP 조회 또는 갱신이 이미 진행 중입니다.'});
      }
      const selected=url.searchParams.get('scope')==='factory' ? teams.filter(t=>t.factory===team.factory) : [team];
      const job={status:'running',from,to,done:0,total:((Date.parse(to)-Date.parse(from))/86400000+1)*selected.length,
        saved:0,skipped:0,unverified:0,warnings:[],current:'',cancel:false};
      maintenanceRange=job;
      void runMaintenanceRange(job,selected,token);
      return send(res,202,job);
    }
    if (req.method === 'POST' && ['/api/refresh','/api/login'].includes(url.pathname)) {
      if (req.headers.origin !== origin || req.headers['x-dashboard-action'] !== '1') return send(res,403,{});
      if (url.pathname === '/api/refresh' && req.headers['x-dashboard-schedule'] === '1') {
        void refreshAll().catch(error=>console.error(error.message));
        return send(res,202,{status:'accepted'});
      }
      const chosen = url.searchParams.get('day');
      if (url.pathname === '/api/refresh' && chosen !== null && !isCalendarDay(chosen)) {
        return send(res,400,{status:'error',message:'올바른 ERP 조회일을 선택하세요.'});
      }
      const result = await (url.pathname === '/api/login' ? login() :
        url.searchParams.get('mode')==='planning' ? refreshPlanning(chosen??today()) : refresh(chosen??undefined));
      return send(res,result.status === 'busy' ? 409 : 200,result);
    }
    send(res,404,{});
  }
  return {handle,refreshPlanning,planDowntimeDays,refreshDowntimeDay};
}

const dashboards = new Map();
async function dashboard(team) {
  if (!dashboards.has(team.id)) dashboards.set(team.id,createDashboard(team));
  return dashboards.get(team.id);
}

let maintenanceRange;
async function runMaintenanceRange(job,selected,token) {
  try {
    let page;
    async function openPage() {
      const config=await readJson(configPath);
      if (config.adapter!=='ksystem-work-report') throw new Error('K-System ERP 조회 설정을 확인하세요.');
      const context=await getErpContext();
      page=await openErpLoginPage(context,config.url);
      const ready=page.locator('#btnDashboard');
      if (!await ready.isVisible()) {
        job.current='전용 Chrome에서 ERP 로그인 대기 중';
        const deadline=Date.now()+5*60*1000;
        while (!job.cancel && !await ready.isVisible()) {
          if (page.isClosed()) throw new Error('ERP 창이 닫혔습니다. 기간 ERP 조회를 다시 눌러주세요.');
          if (Date.now()>=deadline) throw new Error('ERP 로그인 대기 시간이 끝났습니다. 로그인 후 다시 조회해 주세요.');
          await new Promise(resolve=>setTimeout(resolve,1000));
        }
      }
    }
    for (const team of selected) {
      const app=await dashboard(team);
      const plan=app.planDowntimeDays(job.from,job.to);
      for (let day=job.from;day<=job.to && !job.cancel;day=moveDay(day,1)) {
        erpLock.renew(token);
        job.current=team.department+' '+day;
        const target=plan(day);
        if (target.known && !target.centers.length) {
          job.skipped++;
          job.done++;
          continue;
        }
        let result={saved:false,message:'저장된 워크센터 목록 없음'};
        if (target.known) {
          if (!page) await openPage();
          if (job.cancel) break;
          job.current=team.department+' '+day;
          result=await app.refreshDowntimeDay(page,day,target);
        }
        job.done++;
        if (result.saved) job.saved++;
        if (result.message) {
          job.unverified++;
          if (job.warnings.length<10) job.warnings.push(job.current+' · '+result.message);
        }
      }
      if (job.cancel) break;
    }
    job.status=job.cancel ? 'canceled' : job.unverified ? 'partial' : 'ok';
  } catch (error) {
    job.status='error';
    job.message=error.code==='ENOENT' ? erpSetupMessage : error.message.split('\n')[0].slice(0,220);
  } finally {
    erpLock.release(token);
  }
}

let scheduledBatch;
function refreshAll() {
  scheduledBatch ??= runScheduledBatch().finally(()=>{scheduledBatch = undefined;});
  return scheduledBatch;
}

async function runScheduledBatch() {
  const day = today();
  const token = process.pid+':batch:'+randomUUID();
  if (!erpLock.claim(token)) return {status:'busy',message:'ERP 갱신이 실행 중입니다.'};
  let context;
  try {
    context = await getErpContext();
    const results = [];
    for (const team of teams) {
      const app = await dashboard(team);
      results.push({team:team.id,...await app.refreshPlanning(day,context,token)});
      erpLock.renew(token);
    }
    const status = results.every(row=>row.status==='ok') ? 'ok' :
      results.some(row=>row.status==='ok' || row.status==='partial') ? 'partial' : 'error';
    return {status,results};
  } finally {
    if (context && process.argv.includes('--refresh')) await context.close().catch(()=>{});
    erpLock.release(token);
  }
}

async function scheduledRefresh() {
  try {
    const response = await fetch(origin + '/api/refresh',{
      method:'POST',headers:{Origin:origin,'X-Dashboard-Action':'1','X-Dashboard-Schedule':'1'}
    });
    return await response.json();
  } catch (error) {
    if (error.cause?.code!=='ECONNREFUSED') throw error;
    return refreshAll();
  }
}

if (process.argv.includes('--refresh')) {
  const result = await scheduledRefresh();
  console.log(JSON.stringify(result));
  process.exitCode = ['ok','partial','accepted'].includes(result.status) ? 0 : result.status==='busy' ? 2 : 1;
} else {
  http.createServer(async (req,res)=>{
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'");
    try {
      if (req.headers.host!==host) return send(res,403,{});
      const url = new URL(req.url,origin);
      const id = url.searchParams.get('team');
      const team = id===null ? defaultTeam : findTeam(id);
      if (!team) return send(res,400,{message:'지원하는 공장과 생산반을 선택하세요.'});
      const app = await dashboard(team);
      await app.handle(req,res,url);
    } catch {
      send(res,500,{message:'로컬 데이터를 처리하는 중 오류가 발생했습니다.'});
    }
  }).listen(port,'127.0.0.1',()=>{
    console.log(origin);
    if (process.platform==='win32' && process.argv.includes('--open')) {
      const browser = spawn(process.env.DANGJIN_CHROME_PATH || 'chrome.exe',[origin],{stdio:'ignore',detached:true});
      browser.on('error',error=>console.error(error.message));
      browser.unref();
    }
  });
}
