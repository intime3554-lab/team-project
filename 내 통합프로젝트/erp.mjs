import {erpScope} from './erp-scope.mjs';
import { chromium } from 'playwright';
import { queryKSystem } from './ksystem.mjs';
import { collectMetrics } from './erp-metrics.mjs';
import { parse } from 'csv-parse/sync';
import { readFile } from 'node:fs/promises';

const timeout = 18000;
const clean = value => String(value ?? '').trim();
const required = value => typeof value === 'string' && value.trim().length > 0;
export function validateConfig(c) {
  const columns = ['day','code','name','unit','quantity'];
  const fields = [c.url,c.loginRequired,c.startDate,c.endDate,c.queryButton,c.queryResponsePath,
    c.busy,c.empty,c.resultCount,...columns.map(key => c.columns?.[key])];
  if (!fields.every(required) || new Set(columns.map(key => c.columns[key])).size !== columns.length ||
      !Array.isArray(c.scope) || c.scope.length !== 2 || c.scope[0].value !== erpScope().factory ||
      c.scope[1].value !== '생산'+erpScope().number+'반' || !c.scope.every(field => required(field.selector)) ||
      !Array.isArray(c.navigation) ||
      !c.navigation.every(step => required(step.selector)) ||
      !['YYYY-MM-DD','YYYYMMDD'].includes(c.dateFormat) || !['GET','POST'].includes(c.queryResponseMethod) ||
      !c.queryResponsePath.startsWith('/') ||
      !(c.export ? required(c.export.button) : [c.table?.headers,c.table?.rows].every(required))) {
    throw new Error('ERP 연동 설정이 필요합니다. 부서, 날짜, 조회 완료 조건과 결과 열을 확인하세요.');
  }
  if (!['http:', 'https:'].includes(new URL(c.url).protocol)) throw new Error('ERP 주소를 확인하세요.');
}

export function resultRows(headers, values, columns, day) {
  const positions = Object.fromEntries(Object.entries(columns).map(([key, label]) => {
    const indexes = headers.flatMap((header,index) => clean(header) === label ? [index] : []);
    if (indexes.length !== 1) throw new Error('ERP 결과 열을 확인하세요. ' + label);
    return [key,indexes[0]];
  }));
  return values.map(values => {
    const fields = Object.fromEntries(Object.entries(positions).map(([key,index]) => [key,clean(values[index])]));
    if (values.length !== headers.length || fields.day.replaceAll(/[./-]/g,'') !== day.replaceAll('-','') ||
      !fields.code || !fields.name || !fields.unit ||
      !/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(fields.quantity)) {
      throw new Error('ERP 결과에 날짜, 품목, 단위 또는 수량이 잘못된 행이 있습니다.');
    }
    const quantity = Number(fields.quantity.replaceAll(',',''));
    if (!Number.isFinite(quantity) || Math.abs(quantity) > Number.MAX_SAFE_INTEGER) {
      throw new Error('ERP 수량이 지원 범위를 벗어났습니다.');
    }
    const {code,name,unit} = fields;
    return {code,name,unit,quantity};
  });
}

function inFrame(page, selector) {
  return selector ? page.frameLocator(selector) : page;
}

async function setField(page, root, field, expected) {
  const input = root.locator(field.selector);
  if (field.option) {
    await input.selectOption({label: expected}, {timeout});
  } else if (field.open && field.choice) {
    await root.locator(field.open).click({timeout});
    await (field.choiceFrame ? inFrame(page, field.choiceFrame) : root)
      .locator(field.choice).filter({hasText:new RegExp('^\\s*' + expected + '\\s*$')}).dblclick({timeout});
  } else {
    await input.fill(expected, {timeout});
    await input.press('Tab', {timeout});
  }
}

async function verifyField(root, field, expected) {
  const locator = root.locator(field.selector);
  const actual = field.option ? await locator.locator('option:checked').textContent({timeout}) : await locator.inputValue({timeout});
  if (clean(actual) !== expected) throw new Error('ERP 조회 조건을 확인할 수 없습니다. ' + expected);
}

export async function launch(profile, {headless = false} = {}) {
  return chromium.launchPersistentContext(profile, {channel:'chrome', headless, chromiumSandbox:true, acceptDownloads:true});
}

export async function erpPage(context,url) {
  const pages=context.pages().filter(page=>!page.isClosed());
  const origin=new URL(url).origin;
  const candidates=pages.filter(page=>{try{return new URL(page.url()).origin===origin;}catch{return false;}});
  for(const page of candidates) if(await page.locator('#btnDashboard').isVisible()) return page;
  return candidates[0] ?? pages.find(page=>page.url()==='about:blank') ?? await context.newPage();
}

export async function collect(config, profile, day, {context: activeContext, onProduction, onMetric, planningDay, applyVerifiedOpening, plannedCenters, ...browserOptions} = {}) {
  if (!config.adapter) validateConfig(config);
  const context = activeContext ?? await launch(profile, browserOptions);
  let page;
  try {
    page = await erpPage(context,config.url);
    if (config.adapter === 'ksystem-work-report') {
      let rows = await queryKSystem(page,config,day);
      while (planningDay && !rows.some(row=>row.quantity!==0) && [0,6].includes(new Date(day).getUTCDay())) {
        day = new Date(Date.parse(day)-86400000).toISOString().slice(0,10);
        rows = await queryKSystem(page,config,day);
      }
      if (onProduction) await onProduction(rows,day);
      if (onMetric) {
        await collectMetrics(page,day,rows,onMetric,{planningDay,plannedCenters,
          applyVerifiedOpening:applyVerifiedOpening && (records=>applyVerifiedOpening(records,day))});
      }
      return rows;
    }
    page.setDefaultTimeout(timeout);
    await page.goto(config.url, {waitUntil:'domcontentloaded',timeout});
    if (await page.locator(config.loginRequired).isVisible()) throw new Error('ERP 로그인 만료 또는 로그인 필요');
    for (const step of config.navigation) {
      await inFrame(page,step.frame).locator(step.selector).click({timeout});
    }
    const root = inFrame(page,config.frame);
    const date = config.dateFormat === 'YYYYMMDD' ? day.replaceAll('-','') : day;
    const fields = [
      ...config.scope,
      {selector:config.startDate,value:date},
      {selector:config.endDate,value:date},
    ];
    for (const field of fields) {
      await setField(page, root, field, field.value);
    }
    const verifyScope = async () => {
      for (const field of fields) await verifyField(root,field,field.value);
    };
    await verifyScope();
    const busy = root.locator(config.busy);
    await busy.waitFor({state:'hidden',timeout});
    const origin = new URL(config.url).origin;
    const [response] = await Promise.all([
      page.waitForResponse(response => {
        const url = new URL(response.url());
        return url.origin === origin && url.pathname === config.queryResponsePath &&
          response.request().method() === config.queryResponseMethod;
      }, {timeout}),
      busy.waitFor({state:'visible',timeout}),
      root.locator(config.queryButton).click({timeout})
    ]);
    if (!response.ok() || await response.finished()) throw new Error('ERP 조회 요청이 실패했습니다.');
    await busy.waitFor({state:'hidden',timeout});
    if (await page.locator(config.loginRequired).isVisible()) throw new Error('ERP 로그인 만료 또는 로그인 필요');
    await verifyScope();
    const displayed = clean(await root.locator(config.resultCount).innerText({timeout}));
    const match = /^(?:총\s*)?([\d,]+)\s*(?:건)?$/.exec(displayed);
    const count = match ? Number(match[1].replaceAll(',','')) : NaN;
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('ERP 결과 건수를 확인할 수 없습니다.');
    const empty = await root.locator(config.empty).isVisible();
    if (count === 0 && empty) return [];
    if (count === 0 || empty) throw new Error('ERP 결과 건수와 빈 결과 표시가 일치하지 않습니다.');
    let headers, rows;
    if (config.export) {
      const [download] = await Promise.all([
        page.waitForEvent('download',{timeout}), root.locator(config.export.button).click({timeout})
      ]);
      if (!download.suggestedFilename().toLowerCase().endsWith('.csv')) throw new Error('ERP CSV 내보내기 형식을 확인하세요.');
      const bytes = await readFile(await download.path());
      [headers,...rows] = parse(new TextDecoder(config.export.encoding || 'utf-8',{fatal:true}).decode(bytes),{bom:true,skip_empty_lines:true});
    } else {
      headers = await root.locator(config.table.headers).allInnerTexts();
      rows = await root.locator(config.table.rows).evaluateAll(rows =>
        rows.map(row => [...row.querySelectorAll('td')].map(cell => cell.innerText)));
    }
    if (rows.length !== count) throw new Error('ERP 전체 결과 건수와 수집 행 수가 다릅니다. 전체 결과 CSV 또는 전체 표시가 필요합니다.');
    return resultRows(headers || [],rows,config.columns,day);
  } catch (error) {
    if (error.name === 'TimeoutError') {
      if (config.adapter==='ksystem-work-report') throw error;
      throw new Error('ERP 화면 응답 또는 조회 조건 확인 시간 초과. 로그인 및 연동 설정을 확인하세요.');
    }
    throw error;
  } finally {
    if (!activeContext) await context.close();
  }
}
