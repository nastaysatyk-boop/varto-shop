let cats=[["all","✳","Усі товари"]];
let supplierCategories=[];
let categorySearch="";
let products=[],chosen="all",chosenPath="",searchTerm="",cart=[],nextOffset=0,loading=false,hasMore=true,loadError="",requestController=null,requestGeneration=0,searchTimer=null,detailGeneration=0;
// Keep the basket when the visitor closes or refreshes the page.
try{const saved=JSON.parse(localStorage.getItem("varto_cart_v1")||"[]");if(Array.isArray(saved))cart=saved.filter(p=>p&&typeof p.id==="string"&&typeof p.name==="string"&&Number.isFinite(p.price)&&Number.isFinite(p.stock)&&p.stock>0&&Number.isInteger(p.qty)&&p.qty>0).slice(0,20).map(p=>({...p,qty:Math.min(99,p.stock,p.qty)})).filter(p=>p.qty>0)}catch{cart=[]}
const $=s=>document.querySelector(s);
function esc(s){return String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
function safeImage(s){try{const u=new URL(String(s||""));if(u.protocol!=="https:")return "";return u.hostname==="drops.in.ua"&&u.pathname.startsWith("/img/p/")?"/merchant-image?src="+encodeURIComponent(u.href)+"&w=480":u.href}catch{return ""}}
function buildCategoryTree(items){
 const root={name:"",path:"",count:0,children:[]};
 for(const item of items){
  const parts=String(item.path||"Без категорії").split(" / ");
  let node=root,path="";
  parts.forEach((part,index)=>{
   path=path?path+" / "+part:part;
   let child=node.children.find(x=>x.name===part);
   if(!child){child={name:part,path,count:0,children:[]};node.children.push(child)}
   child.count=Math.max(child.count,index===parts.length-1?Number(item.count)||0:child.count);
   node=child;
  });
 }
 const sum=n=>{n.count=n.children.reduce((s,c)=>s+sum(c),0)||n.count;return n.count};
 root.children.forEach(sum);
 return root.children;
}
const expandedCategories=new Set();
function renderCategoryNodes(nodes,level=0,query=""){
 return nodes.map(node=>{
  const matches=!query||node.path.toLocaleLowerCase("uk").includes(query);
  const childMatches=node.children.some(c=>c.path.toLocaleLowerCase("uk").includes(query)||c.children.some(g=>g.path.toLocaleLowerCase("uk").includes(query)));
  if(query&&!matches&&!childMatches)return "";
  const hasChildren=node.children.length>0;
  const expanded=expandedCategories.has(node.path)||!!query;
  return `<div class="category-node">
   <div class="category-row">
    ${hasChildren?`<button class="category-expand" type="button" data-expand="${esc(node.path)}" aria-expanded="${expanded}" aria-label="${expanded?"− Згорнути":"+ Розгорнути"} ${esc(node.name)}">${expanded?"−":"+"}</button>`:"<span class=\"category-expand-placeholder\"></span>"}
    <button class="cat ${chosenPath===node.path?"active":""}" type="button" data-category-path="${esc(node.path)}"><span>${esc(node.name)}</span><small>${node.count.toLocaleString("uk-UA")}</small></button>
   </div>
   ${hasChildren&&expanded?`<div class="category-children">${renderCategoryNodes(node.children,level+1,query)}</div>`:""}
  </div>`;
 }).join("");
}
function drawCats(){
 const q=categorySearch.toLocaleLowerCase("uk").trim();
 const tree=buildCategoryTree(supplierCategories);
 $("#categories").innerHTML=`<button class="cat all-cat ${chosen==="all"?"active":""}" data-cat="all" type="button">Усі товари <small>${supplierCategories.filter(c=>!String(c.path||"").includes(" / ")).reduce((n,c)=>n+(Number(c.count)||0),0).toLocaleString("uk-UA")}</small></button>`+renderCategoryNodes(tree,0,q);
}
async function loadCategories(){
 try{
  const r=await fetch("/api/categories",{cache:"no-store",signal:AbortSignal.timeout(20000)});
  const data=await r.json();
  if(!r.ok||data.status!=="ok")throw Error(data.message||"Не вдалося завантажити категорії");
  supplierCategories=Array.isArray(data.categories)?data.categories:[];
  drawCats();
 }catch(error){console.error("Categories:",error)}
}
document.addEventListener("error",event=>{const img=event.target;if(!(img instanceof HTMLImageElement))return;if(img.dataset.original&&img.dataset.fallback!=="1"){img.dataset.fallback="1";img.src=img.dataset.original;return;}if(img.dataset.fallback==="1"){img.hidden=true;img.parentElement?.classList.add("image-unavailable");}},true);
function productCard(p){
 const image=safeImage(p.image);
 return `<article class="product" data-product="${esc(p.id)}" tabindex="0" role="button" aria-label="Переглянути ${esc(p.name)}"><div class="visual">${image?`<img src="${esc(image)}" data-original="${esc(p.image)}" alt="${esc(p.name)}" width="480" height="360" sizes="(max-width:600px) 25vw, 25vw" loading="lazy" decoding="async">`:"✳"}</div><div class="product-copy"><h3>${esc(p.name)}</h3><b class="product-price">${p.price.toLocaleString("uk-UA")} грн</b><p class="stock">${p.stock>0?"В наявності":"Немає в наявності"}</p><button data-add="${esc(p.id)}" ${p.stock<=0?"disabled":""}>У кошик</button></div></article>`;
}
function updateCatalogControls(){
 $("#catalogTitle").textContent=searchTerm?`Результати пошуку: ${searchTerm}`:chosenPath||"Товари";
 $("#loadMore").hidden=!hasMore;
 $("#loadMore").disabled=loading;
 $("#loadMore").textContent=loading?"Завантажуємо…":"Показати ще товари";
}
function drawProducts(append=false,newItems=null){
 const items=newItems||products;
 if(append&&items.length){
  $("#products").insertAdjacentHTML("beforeend",items.map(productCard).join(""));
 }else if(append&&products.length){
  // Empty final page: preserve products already rendered.
  updateCatalogControls();
  return;
 }else{
  $("#products").innerHTML=items.length?items.map(productCard).join(""):`<div class="empty">${loading?"Завантажуємо товари…":loadError?`${esc(loadError)}<br><button data-retry>Повторити завантаження</button>`:"У цій категорії поки немає товарів."}</div>`;
 }
 updateCatalogControls();
}
async function loadProducts(reset=false){
 if(loading&&!reset)return;
 if(reset){
  requestGeneration++;
  if(requestController)requestController.abort();
  products=[];nextOffset=0;hasMore=true;loadError="";loading=false;
  $("#products").innerHTML="";
 }
 const generation=requestGeneration;
 const controller=new AbortController();
 requestController=controller;loading=true;if(products.length)updateCatalogControls();else drawProducts();
 try{
  const r=await fetch("/api/products?offset="+nextOffset+"&limit=24&categoryPath="+encodeURIComponent(chosenPath)+"&q="+encodeURIComponent(searchTerm),{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(20000)])});
  const data=await r.json();if(!r.ok||data.status!=="ok")throw Error(data.message||"Не вдалося завантажити каталог");
  if(generation!==requestGeneration)return;
  products.push(...data.products);nextOffset=data.nextOffset;hasMore=data.hasMore;loadError="";
  drawProducts(true,data.products);
 }catch(err){
  if(generation!==requestGeneration||err.name==="AbortError")return;
  loadError=String(err?.message||err||"Не вдалося завантажити каталог");
  hasMore=false;
  if(!products.length)drawProducts();
  else $("#products").insertAdjacentHTML("beforeend",`<div class="empty">${esc(loadError)}<br><button data-retry>Повторити завантаження</button></div>`);
 }finally{
  if(generation===requestGeneration){loading=false;requestController=null;updateCatalogControls();if(!products.length)drawProducts()}
 }
}
function drawCart(){try{localStorage.setItem("varto_cart_v1",JSON.stringify(cart))}catch{}$("#count").textContent=cart.reduce((n,p)=>n+p.qty,0);$("#cartLines").innerHTML=cart.length?cart.map(p=>`<div class="cartline"><span>${esc(p.name)}<br>${p.price.toLocaleString("uk-UA")} грн × ${p.qty}<br><button data-qty="-1" data-id="${esc(p.id)}" aria-label="− Зменшити кількість">−</button> <b>${p.qty}</b> <button data-qty="1" data-id="${esc(p.id)}" aria-label="+ Збільшити кількість" ${p.qty>=Math.min(p.stock,99)?"disabled":""}>+</button></span><span>${(p.price*p.qty).toLocaleString("uk-UA")} грн<br><button data-del="${esc(p.id)}">Видалити</button></span></div>`).join(""):"<p>Кошик поки порожній.</p>";$("#total").textContent=cart.reduce((n,p)=>n+p.price*p.qty,0).toLocaleString("uk-UA")+" грн";$("#checkout").disabled=!cart.length;$("#checkout").textContent=cart.length?"Оформити замовлення":"Кошик порожній"}
function closeMenu(){const nav=$("#mainNav");nav.classList.remove("open");$("#navToggle").setAttribute("aria-expanded","false");$("#navToggle").setAttribute("aria-label","Меню")}
function openCart(){$("#cart").classList.add("open");$("#shade").hidden=false}function closeCart(){$("#cart").classList.remove("open");$("#shade").hidden=true}
$("#categories").addEventListener("click",e=>{
 const expand=e.target.closest("[data-expand]");
 if(expand){const path=expand.dataset.expand;expandedCategories.has(path)?expandedCategories.delete(path):expandedCategories.add(path);drawCats();return}
 const b=e.target.closest("[data-cat],[data-category-path]");
 if(!b)return;
 chosen=b.dataset.cat||"path";
 chosenPath=b.dataset.categoryPath||"";
 closeMenu();drawCats();loadProducts(true);$("#catalogTitle").scrollIntoView({behavior:"smooth",block:"start"});
});
$("#categorySearch").addEventListener("input",e=>{categorySearch=e.target.value;drawCats()});
$("#productSearch").addEventListener("input",e=>{searchTerm=e.target.value.trim();clearTimeout(searchTimer);searchTimer=setTimeout(()=>loadProducts(true),350)});
async function openProduct(p){
 if(!p)return;
 const generation=++detailGeneration;
 const dialog=$("#productDialog");
 $("#detailTitle").textContent=p.name;
 $("#detailPrice").textContent=p.price.toLocaleString("uk-UA")+" грн";
 $("#detailDescription").textContent="Завантажуємо повний опис…";
 $("#detailStock").textContent="Завантажуємо фото…";
 $("#detailGallery").innerHTML="<div class=\"detail-no-image\">Завантажуємо фотографії…</div>";
 $("#detailAdd").dataset.add=p.id; $("#detailAdd").disabled=true;
 if(!dialog.open)dialog.showModal();
 try {
  const response=await fetch("/api/product?id="+encodeURIComponent(p.id),{cache:"no-store",signal:AbortSignal.timeout(20000)});
  const result=await response.json();
  if(generation!==detailGeneration||!dialog.open)return;
  if(!response.ok||result.status!=="ok")throw new Error(result.message||"Не вдалося завантажити товар");
  const full=result.product;
  const images=Array.isArray(full.images)?full.images:[full.image].filter(Boolean);
  $("#detailTitle").textContent=full.name;
  $("#detailPrice").textContent=Number(full.price).toLocaleString("uk-UA")+" грн";
  $("#detailDescription").textContent=full.description||"Постачальник не надав опису товару.";
  $("#detailStock").textContent=full.stock>0?"В наявності: "+full.stock:"Немає в наявності";
  $("#detailGallery").innerHTML=images.length?images.map((src,i)=>"<img src=\""+esc(safeImage(src))+"\" data-original=\""+esc(src)+"\" alt=\""+esc(full.name)+" — фото "+(i+1)+"\" loading=\"lazy\" decoding=\"async\">").join(""):"<div class=\"detail-no-image\">Фото відсутні у фіді постачальника</div>";
  $("#detailAdd").dataset.add=full.id;
  $("#detailAdd").disabled=!(full.stock>0);
  const cached=products.find(item=>item.id===full.id); if(cached)Object.assign(cached,full);
 } catch(error) {
  if(generation!==detailGeneration||!dialog.open)return;
  $("#detailDescription").textContent=String(error?.message||"Не вдалося завантажити опис");
  $("#detailStock").textContent="Помилка завантаження";
  $("#detailGallery").innerHTML="<div class=\"detail-no-image\">Не вдалося завантажити фотографії. Закрий картку й відкрий товар повторно.</div>";
 }
}
$("#products").addEventListener("keydown",e=>{if((e.key==="Enter"||e.key===" ")&&e.target.matches("[data-product]")){e.preventDefault();openProduct(products.find(p=>p.id===e.target.dataset.product))}});
$("#products").addEventListener("click",e=>{const card=e.target.closest("[data-product]");if(card&&!e.target.closest("[data-add]")){openProduct(products.find(p=>p.id===card.dataset.product));return}const retry=e.target.closest("[data-retry]");if(retry){loadProducts(true);return}const b=e.target.closest("[data-add]");if(!b)return;const p=products.find(x=>x.id===b.dataset.add);if(!p||p.stock<=0)return;const old=cart.find(x=>x.id===p.id);if(old){if(old.qty<Math.min(p.stock,99))old.qty++;else{alert("Для одного товару можна замовити не більше 99 одиниць.");return}}else{if(cart.length>=20){alert("В одному замовленні можна додати не більше 20 різних товарів.");return}cart.push({...p,qty:1})}drawCart();openCart()});
$("#cartLines").addEventListener("click",e=>{const del=e.target.closest("[data-del]");if(del){cart=cart.filter(x=>x.id!==del.dataset.del);drawCart();return}const qty=e.target.closest("[data-qty]");if(qty){const item=cart.find(x=>x.id===qty.dataset.id);if(!item)return;item.qty=Math.max(0,Math.min(item.stock,99,item.qty+Number(qty.dataset.qty)));if(item.qty===0)cart=cart.filter(x=>x.id!==item.id);drawCart()}});
$("#loadMore").addEventListener("click",()=>loadProducts());
// Наступна партія завантажується лише після натискання кнопки — це не створює зайвих запитів і не витрачає трафік.
$("#cartOpen").onclick=openCart;$("#cartClose").onclick=closeCart;
$("#detailClose").onclick=()=>$("#productDialog").close();$("#productDialog").addEventListener("close",()=>{detailGeneration++});$("#detailAdd").addEventListener("click",e=>{const p=products.find(x=>x.id===e.currentTarget.dataset.add);if(!p||p.stock<=0)return;const old=cart.find(x=>x.id===p.id);if(old){if(old.qty<Math.min(p.stock,99))old.qty++;else return}else{if(cart.length>=20)return;cart.push({...p,qty:1})}drawCart();$("#productDialog").close();openCart()});
$("#navToggle").addEventListener("click",()=>{const nav=$("#mainNav"),open=nav.classList.toggle("open");$("#navToggle").setAttribute("aria-expanded",String(open));$("#navToggle").setAttribute("aria-label","Меню")});$("#menuClose").addEventListener("click",closeMenu);
$("#mainNav").addEventListener("click",e=>{if(e.target.closest("a"))closeMenu()});$("#checkout").onclick=()=>{if(!cart.length)return;closeCart();$("#status").textContent="";$("#orderDialog").showModal()};$("#shade").onclick=closeCart;$("#dialogClose").onclick=()=>$("#orderDialog").close();$("#year").textContent=new Date().getFullYear();
let orderSubmitting=false;
$("#orderForm").addEventListener("submit",async e=>{
 e.preventDefault();if(!cart.length||orderSubmitting)return;
 orderSubmitting=true;
 const form=e.currentTarget,btn=e.submitter||form.querySelector('button[type="submit"]');
 if(btn)btn.disabled=true;
 $("#status").textContent="Перевіряємо ціни й наявність…";
 const baseData=Object.fromEntries(new FormData(form));
 let externalOrderId="";try{externalOrderId=sessionStorage.getItem("varto_pending_order_id")||""}catch{}
 if(!externalOrderId){externalOrderId="VARTO-"+(crypto.randomUUID?crypto.randomUUID():Date.now()+"-"+Math.random().toString(36).slice(2));try{sessionStorage.setItem("varto_pending_order_id",externalOrderId)}catch{}}
 const sendOrder=async()=>{
  const data={...baseData,external_order_id:externalOrderId,items:cart.map(({id,name,price,qty})=>({id,name,price,qty})),total:cart.reduce((n,p)=>n+p.price*p.qty,0)};
  const r=await fetch("/api/order",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data),signal:AbortSignal.timeout(30000)});
  const j=await r.json();return {r,j};
 };
 try{
  let {r,j}=await sendOrder();
  if(r.status===409&&Array.isArray(j.priceChanges)&&j.priceChanges.length){
   const details=j.priceChanges.map(x=>`${x.name}: ${x.oldPrice===null?"ціна невідома":x.oldPrice.toLocaleString("uk-UA")+" грн"} → ${x.newPrice.toLocaleString("uk-UA")} грн × ${x.qty}`).join("\n");
   const accepted=window.confirm("Ціни змінилися:\n\n"+details+"\n\nНова сума кошика: "+cart.reduce((sum,p)=>{const change=j.priceChanges.find(x=>x.id===p.id);return sum+(change?change.newPrice:p.price)*p.qty},0).toLocaleString("uk-UA")+" грн.\n\nПідтвердити нові ціни та надіслати замовлення?");
   if(!accepted){$("#status").textContent="Замовлення не надіслано. Можеш переглянути кошик.";return}
   for(const change of j.priceChanges){const item=cart.find(p=>p.id===change.id);if(item){item.price=change.newPrice;item.name=change.name}}
   drawCart();$("#status").textContent="Надсилаємо замовлення з підтвердженими цінами…";
   ({r,j}=await sendOrder());
  }
  if(!r.ok){const diagnostic=[j.error||"Не вдалося надіслати",j.dropsHttpStatus?`HTTP: ${j.dropsHttpStatus}`:"",j.dropsApiStatus?`Статус API: ${j.dropsApiStatus}`:"",j.dropsReason?`Причина DROPS: ${j.dropsReason}`:""].filter(Boolean).join("\n");throw Error(diagnostic)}
  if(!j.manual)throw Error("Невідомий статус замовлення. Звернись до магазину перед повторною спробою.");$("#status").textContent="✓ ЗАМОВЛЕННЯ ПРИЙНЯТО! Номер: "+j.orderNumber+". Ми зв’яжемося з тобою для підтвердження. Оплата — після узгодження деталей. Замовлення постачальнику ще не відправлено.";$("#status").classList.add("success");$("#status").scrollIntoView({behavior:"smooth",block:"nearest"});try{sessionStorage.removeItem("varto_pending_order_id")}catch{}cart=[];drawCart();form.reset();
 }catch(err){const uncertain=err?.name==="AbortError"||err?.name==="TimeoutError"||err instanceof TypeError;$("#status").textContent=uncertain?"Не вдалося отримати відповідь від сервера. Замовлення могло вже надійти магазину. Не надсилай його повторно — зв’яжися з магазином і назви номер "+externalOrderId+".":err.message}
 finally{orderSubmitting=false;if(btn)btn.disabled=false}
});
drawCats();drawProducts();drawCart();loadCategories().then(()=>loadProducts(true));
