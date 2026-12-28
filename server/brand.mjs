import {fetchIcon} from './icons.mjs';

// This is the only vector image this endpoint can serve. Third-party SVGs
// are never placed in the app's origin.
const placeholder={
  type:'image/svg+xml',
  bytes:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><path fill="none" stroke="#71817b" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" d="M5 27h22M8 27V6l12-2v23M20 13h5v14M12 10h4m-4 5h4m-4 5h4"/></svg>')
};

// The server gets the host exclusively from an authenticated, saved record.
// Keep a small process cache so typing in search never hits a company's site.
export function createBrands(monitor, read=fetchIcon) {
  const cache=new Map(), jobs=new Map(), queue=[];
  let active=0,stopped=false;
  function pump(){
    while(!stopped && queue.length && active<3){
      const job=queue.shift();
      if(job.cancel.signal.aborted)continue;
      active++;
      Promise.resolve().then(()=>read(job.domain,{signal:job.cancel.signal})).catch(()=>null).then(image=>{
        if(job.cancel.signal.aborted)return;
        const now=Date.now();
        const good=image && ['image/png','image/x-icon','image/vnd.microsoft.icon'].includes(image.type)
          && Buffer.isBuffer(image.bytes) && image.bytes.length>0 && image.bytes.length<=256*1024;
        const value=good?image:placeholder;
        if(cache.size>=128)cache.delete(cache.keys().next().value);
        cache.set(job.domain,{value,until:now+(good?24:1)*3600000});
        job.resolve(value);
      }).finally(()=>{
        if(jobs.get(job.domain)===job)jobs.delete(job.domain);
        active--;pump();
      });
    }
  }
  function get(cid){
    const {domain,paused}=monitor.target(cid);
    const cached=cache.get(domain);
    if(cached && (paused || cached.until>Date.now()))return cached.value;
    if(stopped||paused)return placeholder;
    if(jobs.has(domain))return jobs.get(domain).promise;
    const job={...Promise.withResolvers(),domain,cid,cancel:new AbortController()};
    jobs.set(domain,job);queue.push(job);pump();
    return job.promise;
  }
  function reconcile(){
    for(const job of jobs.values()){
      const target=monitor.target(job.cid,true);
      if(stopped||!target||target.paused||target.domain!==job.domain){
        job.cancel.abort();
        job.resolve(placeholder);
        jobs.delete(job.domain);
      }
    }
  }
  return {get,reconcile,stop(){stopped=true;reconcile();cache.clear();}};
}
