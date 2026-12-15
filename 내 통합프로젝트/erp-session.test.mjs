import test from 'node:test';
import assert from 'node:assert/strict';
import {ensureErpReady} from './ksystem.mjs';
import {erpPage} from './erp.mjs';
const config={url:'http://erp.example/'};
test('reuses logged-in screen without navigation or checking the collapsed menu',async()=>{
  await ensureErpReady({locator(selector){assert.equal(selector,'#btnDashboard');return {isVisible:async()=>true};},goto(){assert.fail('must not navigate');}},config);
});
test('selects logged-in ERP tab instead of the first blank or login tab',async()=>{
  const blank={isClosed:()=>false,url:()=> 'about:blank'};
  const login={isClosed:()=>false,url:()=>config.url,locator:()=>({isVisible:async()=>false})};
  const signedIn={isClosed:()=>false,url:()=>config.url,locator:()=>({isVisible:async()=>true})};
  assert.equal(await erpPage({pages:()=>[blank,login,signedIn]},config.url),signedIn);
});
test('does not label a slow or missing application control as login expiry',async()=>{
  const page={url:()=>config.url,locator:selector=>selector==='#btnDashboard'?{isVisible:async()=>false,waitFor:async()=>{throw new Error('timeout');}}:{count:async()=>0}};
  await assert.rejects(ensureErpReady(page,config),/로그인 만료로 판단하지 않았습니다/);
});
