import {AsyncLocalStorage} from 'node:async_hooks';
import {defaultTeam} from './team-scope.mjs';

const storage = new AsyncLocalStorage();
export const erpScope = ()=>storage.getStore() ?? defaultTeam;
export const withErpScope = (scope,callback)=>storage.run(scope,callback);
