import test from 'node:test';
import assert from 'node:assert/strict';
import {desk} from './server.mjs';
function fixture(state) {
  const calls=[], report={place:'Test place',kind:'Transit',break:'Test condition',line:'Test line',proof:'https://example.org/evidence'};
  const row={id:'test',revision:0,status:'quarantine',publication_state:'pending',flags:[],report};
  const service=desk(async(path,b)=>{
    if(!b)return {items:path.endsWith('quarantine')?[row]:[]};
    calls.push(b.action||'revise');
    return path==='revise'?{status:state}:{results:[{ok:true,issueUrl:'https://github.com/NeoColumbus/Project-Columbus/issues/123'}]};
  },async n=>calls.push(n));
  return {service,calls};
}
test('release requires a current human review and successful re-screen',async()=>{
  for(const state of ['candidate','quarantine']){
    const {service,calls}=fixture(state);
    const [row]=await service.list();
    await assert.rejects(service.release({...row,checked:false}));
    await assert.rejects(service.release({...row,stamp:'stale',checked:true}));
    assert.deepEqual(calls,[]);
    const input={...row,checked:true,reason:'Verified fixture evidence'};
    if(state==='candidate'){await service.release(input);assert.deepEqual(calls,['revise','approve','publish','123']);}
    else{await assert.rejects(service.release(input));assert.deepEqual(calls,['revise']);}
  }
});
