// Site adapter. Runs only inside the requested K-System origin.
function siteWindows() {
  const found = [];
  function walk(w) { try {
    const expected='http://58.72.235.17:8100';
    const inherited=w.location.href==='about:blank'&&(w!==window||(w.opener&&w.opener.location.origin===expected));
    if(w.location.origin!==expected&&!inherited)return;
    // K-System may write the report into an inherited, same-origin about:blank frame.
    void w.document.documentElement;found.push(w);for(let i=0;i<w.frames.length;i++)walk(w.frames[i]);
  } catch (_) {} }
  walk(window); return found;
}
function workWindow() { return siteWindows().find(w => w.document.getElementById('datWorkDate_dat') && w.document.getElementById('SS1')); }
function setInput(w, id, value) {
  const e=w.document.getElementById(id); if(!e) throw Error('입력 항목을 찾지 못했습니다: '+id);
  const setter=Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set;
  setter.call(e,value); e.dispatchEvent(new w.Event('input',{bubbles:true})); e.dispatchEvent(new w.Event('change',{bubbles:true})); e.dispatchEvent(new w.Event('blur',{bubbles:true}));
}
function siteState() {
  const w=workWindow();
  return {login:!!document.getElementById('txtLoginId'),ready:!!(w&&w.document.getElementById('SS1').Sheet), home:!!(w||document.getElementById('btnModuleBookmark')), url:location.pathname};
}
function loginSite(id,password) {
  if(location.origin!=='http://58.72.235.17:8100') throw Error('로그인 대상 주소가 다릅니다.');
  setInput(window,'txtLoginId',id); setInput(window,'inputLoginPwd',password);
  const remember=document.getElementById('RememberMe'); if(remember) remember.checked=false;
  document.getElementById('btnLogin').click(); return true;
}
function openWorkPage() {
  if(workWindow()) return true;
  const link=Array.from(document.querySelectorAll('a')).find(e=>(e.textContent+' '+e.title+' '+e.getAttribute('aria-label')).includes('워크센터비가동조회_wooshin'));
  if(!link) throw Error('워크센터비가동조회 메뉴를 찾지 못했습니다. 이 계정의 메뉴 권한을 확인해 주세요.');
  for(const type of ['mousedown','mouseup','click'])link.dispatchEvent(new MouseEvent(type,{bubbles:true,cancelable:true,button:0,view:window}));return true;
}
function prepareQuery(from,to) {
  const w=workWindow(); if(!w) throw Error('비가동 조회 화면을 찾지 못했습니다.');
  const d=w.document, biz=d.getElementById('txtBizUnitName');
  if(!biz || !('ValueCd' in biz)) throw Error('사업단위 제어 항목을 확인할 수 없습니다.');
  biz.ValueCd='2';
  const label=d.getElementById('txtBizUnitName_ul');
  if(String(biz.ValueCd)!=='2' || !label || !label.options || !label.options[label.selectedIndex] || label.options[label.selectedIndex].text.trim()!=='당진공장') throw Error('당진공장 선택을 확인하지 못했습니다.');
  // Use native site control properties so the query model receives the dates.
  for(const pair of [['datWorkDate',from],['datWorkDateTo',to]]) {
    const c=d.getElementById(pair[0]);
    if(c && 'Text' in c) c.Text=pair[1];
    setInput(w,pair[0]+'_dat',pair[1]);
  }
  for(const id of ['txtCustName','txtWorkCenterName','txtNoneWorkReprotName','txtDeptName']) {
    const e=d.getElementById(id); if(e) { if('ValueCd' in e)e.ValueCd=''; if('Text' in e)e.Text=''; }
  }
  // Track query completion and HTTP failures instead of treating a blank grid as success.
  const t=window.__wooshinTracker || (window.__wooshinTracker={pending:0,started:0,finished:0,errors:[]});
  for(const ctx of siteWindows()) {
    ctx.__wooshinTracker=t;
    if(ctx.__wooshinTrackingInstalled)continue;
    ctx.__wooshinTrackingInstalled=true;
    const send=ctx.XMLHttpRequest.prototype.send;
    ctx.XMLHttpRequest.prototype.send=function() {
      t.pending++;t.started++;
      this.addEventListener('loadend',function(){t.pending--;t.finished++;if(this.status<200||this.status>=300)t.errors.push(this.status);},{once:true});
      try { return send.apply(this,arguments); } catch(e){t.pending--;t.errors.push('request');throw e;}
    };
  }
  t.started=0;t.finished=0;t.pending=0;t.errors=[];
  t.queryStarted=false;t.queryFinished=false;t.hasResponse=false;t.methodError='';
  const scope=d.scope;
  if(!scope||typeof scope.Query!=='function')throw Error('사이트 조회 처리 함수를 확인할 수 없습니다.');
  if(!scope.__wooshinOriginalQuery) {
    const original=scope.Query;scope.__wooshinOriginalQuery=original;
    scope.Query=function(event){
      const state=w.__wooshinTracker;state.queryStarted=true;
      try{const result=original.apply(this,arguments);state.hasResponse=!!(event&&event.recvXml);return result;}
      catch(error){state.methodError=String(error.message||error);throw error;}
      finally{state.queryFinished=true;}
    };
  }
  // Clear the display only; this does not delete any server record.
  d.getElementById('SS1').Clear=true;
  w.__wooshinQuery={from,to,clicked:false};
  return {from:d.getElementById('datWorkDate_dat').value,to:d.getElementById('datWorkDateTo_dat').value};
}
function clickQuery() {
  const w=workWindow(); const d=w.document;
  const buttons=Array.from(d.querySelectorAll('#tlbPage_tbl a, #tlbPage_tbl button, [role=button]'));
  const b=buttons.find(e=>e.textContent.trim()==='조회'||e.title==='조회');
  if(!b) throw Error('조회 버튼을 찾지 못했습니다.');
  w.__wooshinQuery.clicked=true;
  b.dispatchEvent(new w.MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0,buttons:1,view:w}));
  b.dispatchEvent(new w.MouseEvent('mouseup',{bubbles:true,cancelable:true,button:0,buttons:0,view:w}));
  return true;
}
function queryState() {
  const w=workWindow();if(!w)return {lost:true};
  const t=w.__wooshinTracker;
  const text=w.document.body.innerText;
  return {pending:t.pending,started:t.started,finished:t.finished,errors:t.errors,queryStarted:t.queryStarted,queryFinished:t.queryFinished,hasResponse:t.hasResponse,methodError:t.methodError,rows:w.document.getElementById('SS1').DataRowCnt,blocked:/조회.*최대.*건|최대.*조회.*건|조회.*제한.*건/.test(text)};
}
function extractRows(offset,limit) {
  const w=workWindow(); if(!w)throw Error('조회 화면 세션이 종료되었습니다.');
  if(!w.__wooshinTracker||!w.__wooshinTracker.queryFinished||!w.__wooshinTracker.hasResponse)throw Error('정상 완료된 조회 응답을 확인하지 못했습니다.');
  const e=w.document.getElementById('SS1'), sheet=e.Sheet, columns=e.Data.Columns;
  if(!sheet||!columns)throw Error('표 데이터 인터페이스가 변경되었습니다.');
  const clean=s=>String(s||'').replace(/\s/g,'');
  const cols=columns.map((c,i)=>({index:i,title:clean(c.Title),field:c.DataField,mask:c.Mask,dec:c.DecLength}));
  const find=(title)=>{const c=cols.find(c=>c.title===title);if(!c)throw Error('필수 열이 없습니다: '+title);return c.index;};
  const wc=find('워크센터명'), reason=find('워크센터비가동명'), date=find('비가동일자'), duration=find('비가동시간');
  const remarkColumn=cols.find(c=>c.field==='Remark'&&c.title==='비가동내용')||cols.find(c=>c.title==='비가동내용');
  if(!remarkColumn)throw Error('비가동내용 열이 없어 원인 분석을 진행할 수 없습니다.');
  const id=cols.find(c=>c.field==='NoneWorkReportSeq'),biz=cols.find(c=>c.field==='BizUnit');
  if(!id||!biz)throw Error('비가동 기록번호 또는 사업단위 열을 확인하지 못했습니다.');
  const start=cols.find(c=>c.title==='비가동시작시간'), end=cols.find(c=>c.title==='종료시'||c.title==='종료시간'||c.title==='비가동종료시간');
  const count=e.DataRowCnt;
  if(!Number.isInteger(count)||count<0||count>1000000)throw Error('조회 행 수를 확인할 수 없습니다.');
  if(offset===0){
    const ids=new Set();
    for(let r=0;r<count;r++){
      const key=String(sheet.getValue(r,id.index)||'');
      if(!key||ids.has(key))throw Error('누락되거나 중복된 비가동 기록번호가 있습니다.');
      if(String(sheet.getValue(r,biz.index))!=='2')throw Error('당진공장 이외의 기록이 포함되어 있습니다.');
      ids.add(key);
    }
  }
  const rows=[];
  for(let r=offset;r<Math.min(count,offset+limit);r++) {
    const val=c=>sheet.getValue(r,c), txt=c=>sheet.getText(r,c);
    rows.push({row:r,recordId:String(val(id.index)||''),bizUnit:String(val(biz.index)||''),workCenter:String(txt(wc)||''),reason:String(txt(reason)||''),remark:String(val(remarkColumn.index)==null?'':val(remarkColumn.index)),date:String(txt(date)||''),duration:String(val(duration)==null?'':val(duration)),durationText:String(txt(duration)||''),start:start?String(txt(start.index)||''):'',end:end?String(txt(end.index)||''):''});
  }
  return {count,columns:cols,rows};
}
