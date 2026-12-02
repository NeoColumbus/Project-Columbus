import http from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const repo = 'NeoColumbus/Project-Columbus';
const worker = 'https://full-city-field-submission.neocolumbus.workers.dev/admin/';
const keys = ['kind','place','break','line','proof'];
const ticket = randomBytes(32).toString('hex');
const stamp = row => createHash('sha256').update(JSON.stringify([row.id,row.revision,row.status,row.report])).digest('hex');
async function call(url, token, body) {
  const r = await fetch(url,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,'content-type':'application/json','user-agent':'full-city-review'},body:body && JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(25000)});
  if (!r.ok) throw Error('Service returned HTTP '+r.status+'. Refresh before retrying.');
  return r.status===204 ? {} : r.json();
}
export function desk(admin, dispatch) {
  async function rows() {
    const batches = await Promise.all(['quarantine','candidate','approved'].map(state=>admin('review?state='+state)));
    return batches.flatMap(x=>x.items).filter(x=>x.publication_state==='pending');
  }
  return {
    list: async()=> (await rows()).map(x=>({id:x.id,stamp:stamp(x),status:x.status,flags:x.flags,report:Object.fromEntries(keys.map(k=>[k,x.report[k]||'']))})),
    async release(input) {
      if(input.checked!==true) throw Error('Check the public evidence first.');
      const row=(await rows()).find(x=>x.id===input.id);
      if(!row || stamp(row)!==input.stamp) throw Error('Record changed. Refresh and review again.');
      const report={...row.report};
      for(const k of keys) {if(typeof input.report?.[k]!=='string') throw Error('Incomplete card.');report[k]=input.report[k].trim();}
      let url; try {url=new URL(report.proof);} catch {}
      if(!url || !['https:','http:'].includes(url.protocol)||url.username||url.password) throw Error('A public evidence URL is required.');
      let state=row.status;
      if(state==='quarantine'||keys.some(k=>report[k] !== (row.report[k]||''))) {
        const result=await admin('revise',{id:row.id,revision:row.revision,report,reason:input.reason});
        state=result.status;
        if(state!=='candidate') throw Error('Still flagged. Refresh to see the screening result. Nothing published.');
      }
      async function act(action) {
        const result=(await admin('review',{action,ids:[row.id]})).results?.[0];
        if(!result?.ok) throw Error('Could not '+action+'. Refresh; do not repeat an uncertain publication.');
        return result;
      }
      if(state==='candidate') await act('approve');
      else if(state!=='approved') throw Error('Not eligible for publication.');
      const {issueUrl}=await act('publish');
      const match=/^https:\/\/github\.com\/NeoColumbus\/Project-Columbus\/issues\/(\d+)$/.exec(issueUrl);
      if(!match) throw Error('Public issue unconfirmed. Check GitHub before retrying.');
      try {await dispatch(match[1]);} catch {return {message:'Public lead created. Proof deployment was not confirmed. Open '+issueUrl+' and apply the publish-proof label if no run started.'};}
      return {message:'Checked report released: '+issueUrl+'. GitHub Actions is building and verifying the Proof Wall.'};
    }
  };
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const token=process.env.FIELD_REVIEW_TOKEN, gh=process.env.GITHUB_TOKEN;
  if(!token||!gh) throw Error('Private review credentials unavailable. Rebuild or restart this review codespace after setup.');
  const service=desk((path,body)=>call(worker+path,token,body), n=>call('https://api.github.com/repos/'+repo+'/actions/workflows/publish-proof.yml/dispatches',gh,{ref:'main',inputs:{issue_number:n}}));
  const page=await readFile(new URL('./index.html',import.meta.url),'utf8');
  http.createServer(async(req,res)=>{
    res.setHeader('cache-control','no-store');res.setHeader('x-content-type-options','nosniff');
    res.setHeader('content-security-policy',"default-src 'none'; script-src 'nonce-"+ticket+"'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const json=(code,obj)=>{res.writeHead(code,{'content-type':'application/json'});res.end(JSON.stringify(obj));};
    try {
      if(req.url==='/'&&req.method==='GET'){res.writeHead(200,{'content-type':'text/html; charset=utf-8'});return res.end(page.replaceAll('DESK_NONCE',ticket));}
      if(req.headers['x-desk-ticket']!==ticket)return json(403,{});
      if(req.url==='/queue'&&req.method==='GET')return json(200,await service.list());
      if(req.url==='/release'&&req.method==='POST'){
        let body='';for await(const chunk of req){body+=chunk;if(body.length>9000)return json(413,{});}
        return json(200,await service.release(JSON.parse(body)));
      }
      json(404,{});
    } catch(e){json(400,{message:e.message});}
  }).listen(8743,'127.0.0.1');
}
