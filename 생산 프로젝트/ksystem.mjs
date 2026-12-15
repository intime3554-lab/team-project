import {erpScope} from './erp-scope.mjs';
const timeout = 20000;
const dayDigits = value => String(value ?? '').replaceAll(/[./-]/g,'').trim();

export function productionSnapshot(sheet, day) {
  const find = label => {
    const positions = sheet.headers.flatMap((header,index) => header === label ? [index] : []);
    if (positions.length !== 1) throw new Error('ERP 실적 열 확인 필요: ' + label);
    return positions[0];
  };
  const date = find('작업일');
  const dept = find('생산부서');
  const code = find('제품번호');
  const name = find('제품명');
  const center = sheet.headers.indexOf('워크센터');
  const qty = find('생산수량');
  const units = sheet.headers.flatMap((header,index) => ['단위','생산단위','제품단위'].includes(header) ? [index] : []);
  if (units.length > 1) throw new Error('ERP 생산 단위 열을 확인하세요.');
  const number = value => {
    const text = String(value ?? '').trim();
    if (!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)) throw new Error('ERP 생산수량 형식을 확인하세요.');
    const quantity = Number(text.replaceAll(',',''));
    if (!Number.isFinite(quantity) || Math.abs(quantity) > Number.MAX_SAFE_INTEGER) throw new Error('ERP 생산수량 범위 초과');
    return quantity;
  };
  const totals = [];
  const rows = [];
  for (const row of sheet.rows) {
    if (row[dept] === 'TOTAL') {
      totals.push(number(row[qty]));
      continue;
    }
    if (!row[date] && !row[dept] && !row[code] && !row[name] && !row[qty]) continue;
    if (dayDigits(row[date]) !== dayDigits(day) || row[dept] !== erpScope().department || !row[code] || !row[name]) {
      throw new Error('ERP 결과에서 '+erpScope().department+', 실적일 또는 품목을 확인할 수 없습니다.');
    }
    const workCenter = center >= 0 ? row[center]?.trim() : '';
    rows.push({code:row[code],name:row[name],...(workCenter ? {workCenter} : {}),unit:units.length ? row[units[0]] || '단위 미표시' : '단위 미표시',quantity:number(row[qty])});
  }
  if (!rows.length && ((sheet.confirmedEmpty && !totals.length) || (totals.length===1 && totals[0]===0))) return [];
  if (!rows.length || totals.length !== 1 ||
      Math.abs(rows.reduce((sum,row) => sum + row.quantity,0) - totals[0]) > 0.005) {
    throw new Error('ERP 상세 생산수량과 화면 TOTAL이 일치하지 않습니다.');
  }
  return rows;
}

function readSheet(host) {
  const win = host.ownerDocument.defaultView;
  const controls = [host, ...host.querySelectorAll('div,canvas')];
  const get = win.GC?.Spread?.Sheets?.findControl;
  let workbook;
  for (const element of controls) {
    workbook = get?.(element);
    if (!workbook && win.jQuery?.fn?.wijspread) {
      try { workbook = win.jQuery(element).wijspread('spread'); } catch {}
    }
    if (workbook?.getActiveSheet) break;
  }
  const sheet = workbook?.getActiveSheet?.();
  if (!sheet) return null;
  const area = win.GC?.Spread?.Sheets?.SheetArea?.colHeader ?? 1;
  const columns = sheet.getColumnCount();
  const headers = Array.from({length:columns},(_,index) => Array.from(
    {length:sheet.getRowCount(area)},(_,row) => String(sheet.getText(row,index,area) ?? '').trim()
  ).filter(Boolean).at(-1)?.replaceAll(/\s/g,'') ?? '');
  const selected = headers.flatMap((header,index) => ['작업일','생산부서','제품번호','제품명','워크센터','생산수량','단위','생산단위','제품단위'].includes(header) ? [index] : []);
  const rows = Array.from({length:sheet.getRowCount()},(_,row) =>
    selected.map(column => String(sheet.getText(row,column) ?? '').trim()));
  return {headers:selected.map(index=>headers[index]),rows};
}

export async function selectProductionDepartment(page,frame) {
  await frame.locator('#txtDeptName_icon').click({timeout});
  const search = page.locator('#txtSheetCodeHelp');
  await search.fill(erpScope().department,{timeout});
  await page.locator('#btnSheetServerQuery').click({timeout});
  const help = page.locator('#queryListArea_c');
  const limit = Date.now() + timeout;
  for (;;) {
    const match = await help.evaluate((host,department) => {
      const win = host.ownerDocument.defaultView;
      const get = win.GC?.Spread?.Sheets?.findControl;
      for (const el of [host,...host.querySelectorAll('div,canvas')]) {
        const sheet = get?.(el)?.getActiveSheet?.();
        if (!sheet) continue;
        const matches = [];
        for (let row = 0; row < sheet.getRowCount(); row++) {
          for (let column = 0; column < sheet.getColumnCount(); column++) {
            if (sheet.getText(row,column)?.trim() === department) matches.push({row,column});
          }
        }
        if (matches.length === 1) {
          const {row,column} = matches[0];
          const rect = sheet.getCellRect(row,column);
          const canvas = host.querySelector('canvas[id$="_cvp_vp"]');
          if (rect && canvas) {
            const bounds = canvas.getBoundingClientRect();
            return {x:bounds.left+rect.x+Math.min(rect.width/2,30),y:bounds.top+rect.y+rect.height/2};
          }
        }
        return null;
      }
      return null;
    },erpScope().department);
    if (match) {
      await page.mouse.dblclick(match.x,match.y);
      break;
    }
    if (Date.now() >= limit) throw new Error('ERP 코드도움에서 '+erpScope().department+'을 확인할 수 없습니다.');
    await new Promise(resolve=>setTimeout(resolve,200));
  }
}

export async function openProductionReport(page) {
  const openReport = page.locator('#TopOpenPageList li').filter({hasText:/작업실적조회/}).locator('#btnCloseOpenPage');
  if (await openReport.count() === 1 && await page.locator('#TopOpenPageList').getByText('작업실적조회',{exact:true}).isVisible()) {
    await page.locator('#TopOpenPageList').getByText('작업실적조회',{exact:true}).click({timeout});
    await page.frameLocator('iframe[id="501504_iframe"]').locator('#cmbBizUnit_ul').waitFor({state:'visible',timeout});
    return;
  }
  let input = page.locator('#inputProgramQuery');
  if (!await input.isVisible()) {
    const expanded=page.locator('#inputQeuryAreaText');
    if(await expanded.isVisible()) input=expanded;
    else {
      await page.getByRole('button',{name:'프로그램조회',exact:true}).click({timeout});
      if(!await input.isVisible() && await expanded.isVisible()) input=expanded;
    }
  }
  await input.fill('작업실적조회',{timeout});
  if(await page.locator('#inputQeuryAreaText').isVisible()) await page.locator('#btnProgramQeuryArea').click({timeout});
  else await input.press('Enter',{timeout});
  const result = page.locator('#pageProgramQueryArea a')
    .filter({hasText:/작업실적조회\s*$/}).filter({visible:true});
  await result.first().waitFor({state:'visible',timeout}).catch(() => {
    throw new Error('ERP 일반 메뉴 검색에서 작업실적조회를 찾을 수 없습니다. 조회 권한을 확인하세요.');
  });
  if (await result.count() !== 1) throw new Error('ERP 일반 메뉴 검색에 작업실적조회가 여러 개 있습니다. 조회 메뉴를 확인하세요.');
  await result.click({timeout});
  await page.locator('iframe[id="501504_iframe"]').waitFor({state:'attached',timeout});
}

export async function ensureErpReady(page,config) {
  // A collapsed menu-search toggle is not proof that the login session expired.
  const ready=()=>page.locator('#btnDashboard').isVisible();
  if(await ready()) return;
  const current=page.url();
  if(!current || current==='about:blank' || new URL(current).origin!==new URL(config.url).origin) {
    await page.goto(config.url,{waitUntil:'domcontentloaded',timeout});
  }
  try { await page.locator('#btnDashboard').waitFor({state:'visible',timeout:20000}); }
  catch {
    const password=page.locator('input[type="password"]:visible');
    if(await password.count()) throw new Error('ERP 로그인 화면입니다. 현재 열린 조회용 창에 로그인하세요.');
    throw new Error('ERP 업무 화면의 로딩을 확인하지 못했습니다. 로그인 만료로 판단하지 않았습니다. 열린 창의 화면 상태를 확인하세요.');
  }
}

export async function queryKSystem(page, config, day) {
  await ensureErpReady(page,config);
  await openProductionReport(page);
  const frame = page.frameLocator('iframe[id="501504_iframe"]');
  const factory = frame.locator('#cmbBizUnit_ul');
  await factory.selectOption({label:erpScope().factory},{timeout}).catch(() => { throw new Error('ERP 작업실적조회에서 '+erpScope().factory+' 사업단위를 선택할 수 없습니다.'); });
  for (const id of ['#txtWorkDate_dat','#txtWorkDateTo_dat']) {
    await frame.locator(id).fill(day,{timeout});
    await frame.locator(id).press('Tab',{timeout});
  }
  const department = frame.locator('#txtDeptName_txt');
  await selectProductionDepartment(page,frame);
  const verify = async () => {
    if (await department.inputValue({timeout}) !== erpScope().department ||
        (await factory.locator('option:checked').textContent({timeout})).trim() !== erpScope().factory ||
        await frame.locator('#txtWorkDate_dat').inputValue({timeout}) !== day ||
        await frame.locator('#txtWorkDateTo_dat').inputValue({timeout}) !== day) {
      throw new Error('ERP 사업단위, 생산부서, 작업일 조건이 일치하지 않습니다.');
    }
  };
  await verify();
  const grid = frame.locator('#SSWorkReport_c');
  const before = JSON.stringify(await grid.evaluate(readSheet,{},{timeout}));
  const emptyMessage = /^(?:조회 결과(?:가)? 없(?:습니다)?|조회된 (?:데이터|자료)(?:가)? 없습니다|(?:해당|조회할) (?:데이터|자료)(?:가)? 없습니다)[.!]?$/;
  let emptyDialog = false;
  const handleDialog = async dialog => {
    if (dialog.type()==='alert' && emptyMessage.test(dialog.message().trim())) emptyDialog = true;
    await dialog.dismiss().catch(()=>{});
  };
  let responseAt = 0;
  const watch = async response => {
    const request = response.request();
    if (!response.ok() || !['fetch','xhr'].includes(request.resourceType())) return;
    try {
      const source = new URL(request.frame().url());
      const endpoint = new URL(response.url());
      if (request.method()!=='POST' || source.origin!==endpoint.origin || endpoint.pathname!=='/api/WebApi' ||
          (source.pathname!=='/' && !source.pathname.endsWith('/501504')) ||
          await response.finished()) return;
      const body = await response.text();
      if (body.trim() && !/^\s*(?:<!doctype|<html|<login)/i.test(body)) responseAt = Date.now();
    } catch {}
  };
  page.on('response',watch);
  page.on('dialog',handleDialog);
  try {
    await frame.getByRole('button',{name:'조회',exact:true}).click({timeout});
    const deadline = Date.now() + timeout;
    for (;;) {
      const sheet = await grid.evaluate(readSheet,{},{timeout});
      if (sheet && (JSON.stringify(sheet) !== before || (responseAt && Date.now()-responseAt>=900)) &&
          sheet.rows.some(row=>row.includes('TOTAL') || row.includes(erpScope().department))) {
        await verify();
        return productionSnapshot(sheet,day);
      }
      const noRows = frame.getByText(emptyMessage);
      const empty = sheet && sheet.rows.every(row=>row.every(value=>!value));
      if (sheet && (emptyDialog || (await noRows.count() === 1 && await noRows.isVisible()) ||
          (empty && responseAt && Date.now()-responseAt>=1200))) {
        await verify();
        return productionSnapshot({...sheet,confirmedEmpty:true},day);
      }
      if (Date.now() >= deadline) throw new Error(day+' ERP에서 새 실적 결과 또는 빈 결과 표시를 확인할 수 없습니다.');
      await new Promise(resolve=>setTimeout(resolve,200));
    }
  } finally {
    page.off('response',watch);
    page.off('dialog',handleDialog);
  }
}
