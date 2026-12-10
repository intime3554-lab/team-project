import pptxgen from 'pptxgenjs';
import JSZip from 'jszip';
import { join } from 'node:path';

const font = 'Malgun Gothic';
const format = new Intl.NumberFormat('ko-KR',{maximumFractionDigits:2});
const amount = (value, unit) => Number.isFinite(value) ? format.format(value)+' '+unit : '자료 없음';
const colors = {
  background:'F4F9FC',panel:'FFFFFF',header:'DDEEF4',detail:'E7F3F7',grid:'B9D3DE',
  ink:'13364D',muted:'39596A',blue:'176E84',purple:'7545A0',amber:'8E490B',red:'982334'
};
const brandLogo = join(import.meta.dirname,'wooshin-logo.png');
const brandNetwork = join(import.meta.dirname,'wooshin-network.png');

async function compatiblePowerPoint(deck) {
  const archive = await JSZip.loadAsync(deck);
  for (const part of archive.file(/^ppt\/slides\/slide\d+\.xml$/)) {
    const xml = await part.async('string');
    const ids = /<p:cNvPr\b[^>]*?\bid="(\d+)"/g;
    let next = 1+Math.max(0,...[...xml.matchAll(ids)].map(match=>Number(match[1])));
    const seen = new Set();
    // Native tables can reuse a drawing ID and emit paragraph properties between text runs.
    const corrected = xml.replace(ids,(tag,id)=>{
      if (seen.has(id)) return tag.replace(/\bid="\d+"$/,`id="${next++}"`);
      seen.add(id);
      return tag;
    }).replace(/<a:p(?:\s[^>]*)?>[\s\S]*?<\/a:p>/g,paragraph=>{
      let first = true;
      return paragraph.replace(/<a:pPr(?:\s[^>]*?)?(?:\/>|>[\s\S]*?<\/a:pPr>)/g,properties=>{
        if (!first) return '';
        first = false;
        return properties;
      });
    });
    if (corrected!==xml) archive.file(part.name,corrected);
  }
  for (const part of archive.file(/^ppt\/charts\/chart\d+\.xml$/)) {
    const xml = await part.async('string');
    // Line charts require grouping and two axes, and the category skip comes before the last label option.
    const corrected = xml.replace(/<c:lineChart>[\s\S]*?<\/c:lineChart>/g,chart=>{
      let axes = 0;
      return chart.replace('<c:lineChart>','<c:lineChart><c:grouping val="standard"/>')
        .replace(/<c:invertIfNegative\b[^>]*\/>/g,'')
        .replace(/(<c:dLbls>[\s\S]*?<\/c:dLbls>)(<c:marker>[\s\S]*?<\/c:marker>)/g,'$2$1')
        .replace(/<c:axId\b[^>]*\/>/g,axis=>++axes<=2 ? axis : '');
    }).replace(/(<c:noMultiLvlLbl\b[^>]*\/>)(\s*)(<c:tickLblSkip\b[^>]*\/>)/g,'$3$2$1');
    if (corrected!==xml) archive.file(part.name,corrected);
  }
  const presentation = await archive.file('ppt/presentation.xml').async('string');
  archive.file('ppt/presentation.xml',presentation.replace(
    /(<p:sldIdLst>[\s\S]*?<\/p:sldIdLst>)(\s*)(<p:notesMasterIdLst>[\s\S]*?<\/p:notesMasterIdLst>)/,'$3$2$1'));
  return archive.generateAsync({type:'nodebuffer',compression:'DEFLATE'});
}

export async function monthlyPowerPoint(month, data, centerAnalyses, teamName='당진공장 생산1반') {
  const pptx = new pptxgen();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = teamName;
  pptx.title = month+' 월간 실적 분석';
  pptx.theme = {headFontFace:font,bodyFontFace:font,lang:'ko-KR'};
  const totalDefects = Object.entries(data.defectTotals).map(([unit,value])=>amount(value,unit)).join(' / ') ||
    (data.defectDays ? '등록 수량 0' : '자료 없음');
  const scope = data.centers.find(([code])=>code===data.center)?.[1] ?? '전체 워크센터';
  const text = (slide,value,x,y,w,h,options={})=>slide.addText(value,{
    x,y,w,h,fontFace:font,fontSize:17,margin:0,color:colors.ink,valign:'mid',...options
  });
  const block = (slide,x,y,w,h,color) => slide.addShape(pptx.ShapeType.rect,{
    x,y,w,h,fill:{color},line:{color,transparency:100}
  });
  const frame = slide => {
    slide.background = {color:colors.background};
    block(slide,0,0,0.09,7.5,colors.blue);
  };
  const brand = (slide,x,y,w) => {
    const h=w*310/720;
    slide.addImage({path:brandNetwork,x,y,w,h});
    const logoWidth=w*0.58;
    const logoHeight=logoWidth*50/167;
    slide.addImage({path:brandLogo,x:x+(w-logoWidth)/2,y:y+(h-logoHeight)/2,w:logoWidth,h:logoHeight,
      altText:'우신공업 로고'});
  };
  const page = (title,subtitle) => {
    const slide = pptx.addSlide();
    frame(slide);
    text(slide,title,0.65,0.38,10.1,0.64,{fontSize:30,bold:true});
    text(slide,subtitle,0.65,1.12,10.1,0.38,{fontSize:15,color:colors.muted});
    brand(slide,10.95,0.42,1.72);
    block(slide,0.65,1.52,12.02,0.015,colors.grid);
    text(slide,month+'   |   '+teamName+'   |   '+scope,0.65,7.08,12.03,0.25,{fontSize:10,color:colors.muted});
    return slide;
  };
  const addTrend = (slide, rows, fields, chartColors, unit, {x=0.65,y=1.65,w=12.02,h=5.15}={}) => {
    const dates = [...new Set(rows.map(row=>row.day))].sort();
    if (!dates.length || !rows.some(row=>fields.some(([key])=>Number.isFinite(row[key])))) {
      text(slide,'저장된 추이 자료가 없습니다.',x+0.12,y+0.25,w-0.24,0.5,{fontSize:15});
      return;
    }
    const byDate = new Map(rows.map(row=>[row.day,row]));
    const series = fields.map(([key,name])=>({name,labels:dates.map(day=>day.slice(5).replace('-','.')),
      values:dates.map(day=>byDate.get(day)?.[key] ?? null)}));
    const compact = w<6;
    slide.addChart(pptx.ChartType.line,series,{
      x,y,w,h,chartColors,showLegend:fields.length>1,legendPos:'b',legendFontFace:font,
      legendFontSize:compact ? 10 : 13,lineSize:compact ? 2 : 2.75,lineDataSymbol:'circle',lineDataSymbolSize:compact ? 4 : 6,
      catAxisLabelRotate:dates.length>(compact ? 7 : 15) ? 45 : 0,
      catAxisLabelFrequency:String(Math.max(1,Math.ceil(dates.length/(compact ? 10 : 20)))),
      catAxisLabelFontSize:compact ? 9 : 12,valAxisLabelFontSize:compact ? 10 : 12,
      valAxisMinVal:0,displayBlanksAs:'gap',
      showValAxisTitle:!compact,valAxisTitle:unit,valAxisTitleFontFace:font,valAxisTitleFontSize:13,
      catAxisLabelColor:colors.ink,valAxisLabelColor:colors.ink,legendColor:colors.ink,valAxisTitleColor:colors.ink,
      catAxisLineColor:colors.grid,valAxisLineColor:colors.grid,valGridLine:{color:colors.grid,size:1},
      showValue:!compact && dates.length<=8,dataLabelColor:colors.ink,dataLabelPosition:'t',dataLabelFontSize:13,
      chartArea:{fill:{color:colors.panel},border:{color:colors.grid,pt:1}},plotArea:{fill:{color:colors.panel}},
      layout:compact ? {x:0.16,y:0.08,w:0.76,h:0.66} : {x:0.09,y:0.05,w:0.87,h:0.76}
    });
  };
  const addDefectContents = (rows, totalLabel) => {
    const maxima = new Map();
    for (const {unit,quantity} of rows) maxima.set(unit,Math.max(maxima.get(unit) ?? 0,quantity));
    const batches = [[]];
    const ordered = [...rows].sort((a,b)=>a.workCenter.localeCompare(b.workCenter,'ko'));
    for (const row of ordered) {
      const batch = batches.at(-1);
      const centers = new Set(batch.map(entry=>entry.workCenter));
      if (batch.length===9 || (centers.size===3 && !centers.has(row.workCenter))) batches.push([]);
      batches.at(-1).push(row);
    }
    for (const [index,batch] of batches.entries()) {
      const slide = page('불량 내용별 수량'+(index ? ' · 계속' : ''),totalLabel);
      if (!batch.length) {
        text(slide,'선택 범위에 저장된 유형별 기록이 없습니다.',0.75,2.05,11.8,0.5);
        continue;
      }
      const values = [
        ['워크센터','불량 내용','단위','합계'].map(value=>({text:value,options:{fill:colors.header,color:colors.blue,bold:true}})),
        ...batch.map(row=>{
          const highest = row.quantity>0 && maxima.get(row.unit)===row.quantity;
          const highlight = {color:colors.red,bold:true};
          return [row.workCenter,highest ? {text:row.name,options:highlight} : row.name,row.unit,
            highest ? {text:format.format(row.quantity),options:highlight} : format.format(row.quantity)];
        })
      ];
      slide.addTable(values,{x:0.7,y:1.7,w:11.93,colW:[3.44,6.09,1.1,1.3],fontFace:font,fontSize:16,
        color:colors.ink,border:{type:'solid',color:colors.grid,pt:0.5},fill:colors.panel,rowH:0.46,margin:0.08,autoPage:true,
        autoPageRepeatHeader:true,autoPageHeaderRows:1});
    }
  };
  const downtimePages = (report, includeCenter) => {
    const pages = [[]];
    const lineLimit = 10;
    const charsPerLine = 15;
    let lines = 0;
    const append = (cells, height, reserve=0) => {
      if (lines && lines+height+reserve>lineLimit) {
        pages.push([]);
        lines = 0;
      }
      pages.at(-1).push(cells);
      lines += height;
    };
    const longest = Math.max(0,...report.downtimeTypes.map(row=>row.quantity));
    for (const row of report.downtimeTypes) {
      const highest = longest>0 && row.quantity===longest;
      const style = {color:highest ? colors.red : colors.ink,bold:true};
      const typeCells = [
        {text:row.name,options:style},
        {text:amount(row.quantity,row.unit),options:style}
      ];
      const days = new Map();
      for (const record of includeCenter ? [] : row.records ?? []) {
        if (!days.has(record.day)) days.set(record.day,[]);
        days.get(record.day).push(record);
      }
      append(typeCells,1,days.size ? 2 : 0);
      for (const [day,records] of days) {
        const subtotal = records.reduce((total,record)=>total+record.quantity,0);
        const dayCells = [
          {text:day.slice(5)+' · '+records.length+'건 소계',options:{fill:colors.header,color:colors.blue,bold:true}},
          {text:amount(subtotal,row.unit),options:{fill:colors.header,color:colors.blue,bold:true}}
        ];
        const entries = records.map(record=>{
          const memo = record.memo || 'ERP 상세 내용 미등록';
          return {record,memo,height:memo.split('\n').reduce((sum,line)=>sum+Math.max(1,Math.ceil(line.length/charsPerLine)),0)};
        });
        if (lines+1+entries[0].height>lineLimit) {
          pages.push([]);
          lines = 0;
          append(typeCells,1);
        }
        append(dayCells,1);
        for (const {record,memo,height} of entries) {
          if (lines+height>lineLimit && lines>2) {
            pages.push([]);
            lines = 0;
            append(typeCells,1);
            append(dayCells,1);
          }
          append([{text:memo,options:{fill:colors.detail,color:colors.ink}},
            {text:amount(record.quantity,row.unit),options:{fill:colors.detail,color:colors.ink}}],height);
        }
      }
    }
    return pages;
  };
  const addDowntimeTable = (slide, rows, {x,y,w,fontSize}) => {
    const header = ['유형 · 일자 · ERP 등록 내용','시간'].map(value=>({text:value,options:{fill:colors.header,color:colors.blue,bold:true}}));
    slide.addTable([header,...rows],{x,y,w,colW:[w-1.2,1.2],fontFace:font,fontSize,
      color:colors.ink,border:{type:'solid',color:colors.grid,pt:0.5},fill:colors.panel,rowH:0.32,margin:0.05,
      autoPage:false});
  };
  const cover = pptx.addSlide();
  frame(cover);
  brand(cover,0.65,1.18,3.35);
  block(cover,4.2,0.95,0.035,1.98,colors.blue);
  text(cover,teamName,4.52,0.92,7.95,0.42,{fontSize:17,color:colors.blue,bold:true});
  text(cover,'월간 생산성·비가동·불량 분석',4.52,1.43,7.95,0.9,{fontSize:35,bold:true});
  text(cover,month+'   |   '+scope,4.52,2.46,7.95,0.46,{fontSize:19,color:colors.muted});
  block(cover,0.8,3.42,5.68,1.52,colors.panel);
  block(cover,6.68,3.42,5.84,1.52,colors.panel);
  text(cover,'총비가동시간',1.04,3.62,5.2,0.34,{fontSize:17,color:colors.muted,bold:true});
  text(cover,amount(data.downtimeTotal,'분'),1.04,4.01,5.2,0.66,{fontSize:32,color:colors.amber,bold:true});
  text(cover,'총불량수량',6.92,3.62,5.35,0.34,{fontSize:17,color:colors.muted,bold:true});
  text(cover,totalDefects,6.92,4.01,5.35,0.66,{fontSize:32,color:colors.red,bold:true,fit:'shrink'});
  text(cover,'출처  ERP 품목별 생산성 실적분석 · 비가동 실적등록 · 불량내역현황\n표시 범위  로컬 현황판에 저장된 조회 결과',0.8,6.15,11.7,0.67,
    {fontSize:14,color:colors.muted});
  const perPage = 3;
  const columnX = index=>0.65+index*4.10;
  const columnWidth = 3.82;
  const defectTotalLabel = report => Object.entries(report.defectTotals)
    .map(([unit,value])=>amount(value,unit)).join(' / ') || (report.defectDays ? '등록 수량 0' : '자료 없음');
  const productivityFields = [['quantity','총생산성'],['actualProductivity','실생산성']];
  addDefectContents(data.defectContents,'총불량수량 '+totalDefects);
  for (let offset=0; offset<centerAnalyses.length; offset+=perPage) {
    const group = centerAnalyses.slice(offset,offset+perPage);
    const codes = group.map(([center])=>center.split(':')[0].trim()).join(' / ');
    const productivity = page('워크센터별 생산성 추이',codes+' · 일별 ERP 가중 생산성 · EA/HR');
    for (const [index,[center,report]] of group.entries()) {
      const x = columnX(index);
      text(productivity,center,x,1.63,columnWidth,0.52,{fontSize:14,bold:true});
      addTrend(productivity,report.productivity,productivityFields,[colors.blue,colors.purple],'EA/HR',
        {x,y:2.25,w:columnWidth,h:4.55});
    }
    const slide = page('워크센터별 월간 비가동 추이',codes+' · ERP 비가동 실적등록 · 분');
    for (const [index,[center,report]] of group.entries()) {
      const x = columnX(index);
      text(slide,center,x,1.63,columnWidth,0.52,{fontSize:14,bold:true});
      text(slide,'총비가동시간 '+amount(report.downtimeTotal,'분'),x,2.17,columnWidth,0.4,
        {fontSize:17,bold:true,color:colors.amber});
      addTrend(slide,report.downtimeDaily,[['quantity','비가동시간']],[colors.amber],'분',{x,y:2.68,w:columnWidth,h:4.12});
    }
    const typePages = group.map(([,report])=>downtimePages(report,false));
    const pageCount = Math.max(...typePages.map(pages=>pages.length));
    for (let indexPage=0; indexPage<pageCount; indexPage++) {
      const detail = page('워크센터별 비가동 유형별 시간'+(indexPage ? ' · 계속' : ''),codes+' · ERP 비가동 실적등록 · 분');
      for (const [index,[center,report]] of group.entries()) {
        const x = columnX(index);
        text(detail,center,x,1.63,columnWidth,0.52,{fontSize:14,bold:true});
        text(detail,'실적등록 합계 '+amount(report.registeredTotal,'분'),x,2.17,columnWidth,0.38,{fontSize:16,bold:true});
        const rows = typePages[index][indexPage] ?? [];
        if (!rows.length) {
          text(detail,indexPage ? '추가 항목 없음' : '저장된 유형별 기록이 없습니다.',x,2.75,columnWidth,0.45,{fontSize:14});
          continue;
        }
        addDowntimeTable(detail,rows,{x,y:2.7,w:columnWidth,fontSize:13});
      }
    }
    const defectsPerColumn = 4;
    const defectRows = group.map(([,report])=>[...(report.defectRecords ?? [])]
      .sort((a,b)=>a.day.localeCompare(b.day) || (a.code ?? '').localeCompare(b.code ?? '')));
    const defectPageCount = Math.max(1,...defectRows.map(rows=>Math.ceil(rows.length/defectsPerColumn)));
    for (let indexPage=0; indexPage<defectPageCount; indexPage++) {
      const detail = page('워크센터별 총불량수량 및 품번별 상세'+(indexPage ? ' · 계속' : ''),
        codes+' · ERP 불량내역현황');
      for (const [index,[center,report]] of group.entries()) {
        const x = columnX(index);
        text(detail,center,x,1.63,columnWidth,0.50,{fontSize:14,bold:true,fit:'shrink'});
        text(detail,'총불량수량 '+defectTotalLabel(report),x,2.16,columnWidth,0.42,
          {fontSize:17,bold:true,color:colors.red,fit:'shrink'});
        const start = indexPage*defectsPerColumn;
        const rows = defectRows[index].slice(start,start+defectsPerColumn);
        if (!rows.length) {
          text(detail,indexPage ? '추가 기록 없음' : '저장된 불량 기록 없음',x,2.75,columnWidth,0.42,
            {fontSize:14,color:colors.muted});
        }
        for (const [rowIndex,row] of rows.entries()) {
          const y = 2.69+rowIndex*1.03;
          block(detail,x,y,columnWidth,0.94,colors.panel);
          text(detail,row.day.slice(5)+'  '+(row.code || '품번 미등록'),x+0.10,y+0.05,columnWidth-0.95,0.25,
            {fontSize:13,bold:true,color:colors.blue,fit:'shrink'});
          text(detail,amount(row.quantity,row.unit),x+columnWidth-0.83,y+0.05,0.72,0.25,
            {fontSize:13,bold:true,color:colors.red,align:'right',fit:'shrink'});
          const description = row.type && row.type!==row.content && !row.content?.startsWith(row.type)
            ? row.type+' · '+row.content : row.content;
          text(detail,description || 'ERP 불량 내용 미등록',x+0.10,y+0.34,columnWidth-0.20,0.53,
            {fontSize:13,fit:'shrink'});
        }
      }
    }
  }
  if (!data.center) {
    const overview = page('월간 비가동 추이','ERP 비가동 실적등록 · 전체 워크센터 일별 비가동시간 합계');
    addTrend(overview,data.downtimeDaily,[['quantity','비가동시간']],[colors.blue],'분',{w:7.68,h:5.0});
    block(overview,8.57,1.65,4.10,1.48,colors.panel);
    text(overview,'비가동 실적등록 총시간',8.79,1.86,3.66,0.32,{fontSize:15,color:colors.muted});
    text(overview,amount(data.downtimeTotal,'분'),8.79,2.22,3.66,0.62,{fontSize:30,bold:true,color:colors.blue});
    block(overview,8.57,3.32,4.10,3.33,colors.panel);
    text(overview,'비가동 실적등록 유형별 합계',8.79,3.52,3.66,0.35,{fontSize:16,bold:true});
    for (const [index,row] of data.downtimeTypes.slice(0,3).entries()) {
      const y=4.1+index*0.56;
      const color=row.quantity>0 && row.quantity===data.downtimeTypes[0].quantity ? colors.red : colors.ink;
      text(overview,row.name,8.79,y,2.4,0.33,{fontSize:14,color,fit:'shrink'});
      text(overview,amount(row.quantity,row.unit),11.21,y,1.23,0.33,{fontSize:14,bold:true,color,align:'right'});
    }
    if (data.downtimeTypes.length>3) text(overview,'전체 항목은 다음 유형표에 표시',8.79,6.1,3.66,0.28,{fontSize:12,color:colors.muted});
    for (const [index,rows] of downtimePages(data,true).entries()) {
      const slide = page('비가동 유형별 시간'+(index ? ' · 계속' : ''),'전체 워크센터 · 비가동 실적등록 합계 '+
        amount(data.registeredTotal,'분'));
      if (rows.length) addDowntimeTable(slide,rows,{x:0.7,y:1.7,w:11.93,fontSize:16});
      else text(slide,'저장된 유형별 기록이 없습니다.',0.75,2.05,11.8,0.5);
    }
  }
  return compatiblePowerPoint(await pptx.write({outputType:'nodebuffer'}));
}
