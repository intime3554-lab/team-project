const fs=require('fs'),vm=require('vm'),assert=require('assert');
const adapter=fs.readFileSync(__dirname+'/erp-automation.js','utf8');
const columns=[['NO','NoneWorkReportSeq'],['워크센터명','WorkCenterName'],['워크센터비가동명','UMNoneWorkKindName'],['비가동일자','WorkDate'],['비가동시간','NoneWorkTime'],['비가동내용','Remark'],['사업단위','BizUnit']].map(([Title,DataField])=>({Title,DataField}));
const records=[['100','설비 A','설비고장수리','2026-01-26',1.5,'실린더 누유\n교체',2],['101','설비 A','설비점검','2026-01-26',0.5,'',2]];
function extract(cols=columns,values=records,offset=0,limit=100){
  const ss={Data:{Columns:cols},DataRowCnt:values.length,Sheet:{getValue:(r,c)=>values[r][c],getText:(r,c)=>String(values[r][c]??'')}};
  const document={getElementById:id=>id==='SS1'?ss:id==='datWorkDate_dat'?{}:null};
  const window={location:{origin:'http://58.72.235.17:8100'},frames:[],document,__wooshinTracker:{queryFinished:true,hasResponse:true}};
  return vm.runInNewContext(adapter+`;extractRows(${offset},${limit})`,{window,document});
}
let output=extract();assert.equal(output.count,2);assert.equal(output.rows[0].remark,'실린더 누유\n교체');assert.equal(output.rows[1].remark,'');console.log('PASS remark 원문·줄바꿈·빈값 취득');
assert.equal(extract(columns,records,1,1).rows[0].recordId,'101');console.log('PASS 전체 행 수·분할 취득');
assert.throws(()=>extract(columns.map(c=>c.DataField==='Remark'?{Title:'기타',DataField:'Other'}:c)),/비가동내용 열/);console.log('PASS 내용 열 누락은 오류 처리');
let wrong=records.map(r=>[...r]);wrong[1][6]=3;assert.throws(()=>extract(columns,wrong),/당진공장/);console.log('PASS 다른 공장 기록 거부');
let duplicates=records.map(r=>[...r]);duplicates[1][0]='100';assert.throws(()=>extract(columns,duplicates),/중복/);console.log('PASS 중복 기록번호 거부');
const doc={documentElement:{},getElementById:()=>null};
const inherited={location:{origin:'null',href:'about:blank'},document:doc,frames:[]};
const foreign={location:{origin:'https://example.com',href:'https://example.com/'},document:doc,frames:[]};
const root={location:{origin:'http://58.72.235.17:8100',href:'http://58.72.235.17:8100/'},document:doc,frames:[inherited,foreign]};
assert.equal(vm.runInNewContext(adapter+';siteWindows().length',{window:root,document:doc}),2);
console.log('PASS 상속된 about:blank 프레임 허용·외부 origin 제외');
console.log('ALL ADAPTER TESTS PASSED');
