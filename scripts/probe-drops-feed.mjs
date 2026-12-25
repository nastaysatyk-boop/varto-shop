const base = "https://drops.in.ua/feed/235563f1cc070d84";
const warehouseIds = [98,151,86,80,138,145,137,81,146,85,156,87,97,157,147,158];
const candidates = [
  ...warehouseIds.map(id => ({label:"path-"+id,url:base+"/"+id+"/prom.xml"})),
  ...[151,86,80].map(id => ({label:"query-supplier-"+id,url:base+"/all/prom.xml?supplier="+id})),
  ...[151,86,80].map(id => ({label:"query-warehouse-"+id,url:base+"/all/prom.xml?warehouse="+id})),
  {label:"category-path",url:base+"/cprom-node-1ef9cc7ee5/prom.xml"},
  {label:"category-query",url:base+"/all/prom.xml?category=cprom-node-1ef9cc7ee5"},
  {label:"category-prom-query",url:base+"/all/prom.xml?category=prom-15230399"},
  {label:"page-limit",url:base+"/all/prom.xml?page=1&limit=1000"},
  {label:"offset-limit",url:base+"/all/prom.xml?offset=0&limit=1000"}
];
for (const item of candidates) {
  try {
    const response = await fetch(item.url, {
      headers: {"accept-encoding":"identity","user-agent":"VARTO-Feed-Probe/1.0"},
      cache:"no-store",
      signal:AbortSignal.timeout(15000)
    });
    const headers = {
      status:response.status,
      type:response.headers.get("content-type"),
      length:response.headers.get("content-length"),
      encoding:response.headers.get("content-encoding"),
      range:response.headers.get("content-range"),
      etag:response.headers.get("etag")
    };
    let prefix="";
    if(response.ok){
      const reader=response.body?.getReader();
      if(reader){
        const first=await reader.read();
        prefix=new TextDecoder().decode(first.value||new Uint8Array()).slice(0,400).replace(/\s+/g," ");
        await reader.cancel().catch(()=>{});
      }
    } else await response.body?.cancel().catch(()=>{});
    console.log("FEED_PROBE",item.label,JSON.stringify(headers),"prefix",JSON.stringify(prefix));
  } catch(error) {
    console.log("FEED_PROBE",item.label,"ERROR",String(error?.message||error));
  }
}
