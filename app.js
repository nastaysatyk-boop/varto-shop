const cats=[["all","✳","Усі товари"],["home","⌂","Для дому"],["clothes","◌","Одяг і взуття"],["kids","♡","Дитячі товари"],["auto","⚙","Автотовари"],["beauty","✿","Краса й догляд"],["tech","⌁","Техніка"],["pets","♧","Для тварин"],["tools","⌘","Інструменти"],["daily","＋","Щоденні товари"]];
let products=[],chosen="all",cart=[],nextOffset=0,loading=false,hasMore=true;
const $=s=>document.querySelector(s);
function esc(s){return String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]))}
function drawCats(){$("#categories").innerHTML=cats.map(([id,ico,label])=>`<button class="cat ${chosen===id?"active":""}" data-cat="${id}"><span>${ico}</span><b>${label}</b></button>`).join("")}
function drawProducts(){
 const items=chosen==="all"?products:products.filter(p=>p.category===chosen);
 $("#products").innerHTML=items.length?items.map(p=>`<article class="product"><div class="visual">${p.image?`<img src="${esc(p.image)}" alt="${esc(p.name)}" loading="lazy">`:"✳"}</div><h3>${esc(p.name)}</h3><p>${esc(p.description||p.categoryName||"")}</p><b>${p.price.toLocaleString("uk-UA")} грн</b><p class="stock">${p.stock>0?"В наявності: "+p.stock:"Немає в наявності"}</p><button data-add="${esc(p.id)}" ${p.stock<=0?"disabled":""}>У кошик</button></article>`).join(""):`<div class="empty">${loading?"Завантажуємо товари…":"У цій категорії поки немає товарів."}</div>`;
 $("#catalogTitle").textContent=chosen==="all"?"Товари":cats.find(c=>c[0]===chosen)[2];
 $("#loadMore").hidden=!hasMore;
}
async function loadProducts(reset=false){
 if(loading)return;loading=true;if(reset){products=[];nextOffset=0;hasMore=true}drawProducts();
 try{
  const r=await fetch("/api/products?offset="+nextOffset+"&limit=24&category="+encodeURIComponent(chosen));
  const data=await r.json();if(!r.ok||data.status!=="ok")throw Error(data.message||"Не вдалося завантажити каталог");
  products.push(...data.products);nextOffset=data.nextOffset;hasMore=data.hasMore;
 }catch(err){$("#products").innerHTML=`<div class="empty">${esc(err.message)}. Спробуй оновити сторінку.</div>`;hasMore=false}
 finally{loading=false;drawProducts()}
}
function drawCart(){$("#count").textContent=cart.reduce((n,p)=>n+p.qty,0);$("#cartLines").innerHTML=cart.length?cart.map(p=>`<div class="cartline"><span>${esc(p.name)}<br>${p.price.toLocaleString("uk-UA")} грн × ${p.qty}</span><span>${(p.price*p.qty).toLocaleString("uk-UA")} грн<br><button data-del="${esc(p.id)}">Видалити</button></span></div>`).join(""):"<p>Кошик поки порожній.</p>";$("#total").textContent=cart.reduce((n,p)=>n+p.price*p.qty,0).toLocaleString("uk-UA")+" грн";$("#checkout").disabled=!cart.length}
function openCart(){$("#cart").classList.add("open");$("#shade").hidden=false}function closeCart(){$("#cart").classList.remove("open");$("#shade").hidden=true}
$("#categories").addEventListener("click",e=>{const b=e.target.closest("[data-cat]");if(b){chosen=b.dataset.cat;drawCats();loadProducts(true)}});
$("#products").addEventListener("click",e=>{const b=e.target.closest("[data-add]");if(!b)return;const p=products.find(x=>x.id===b.dataset.add);if(!p||p.stock<=0)return;const old=cart.find(x=>x.id===p.id);if(old){if(old.qty<p.stock)old.qty++}else cart.push({...p,qty:1});drawCart();openCart()});
$("#cartLines").addEventListener("click",e=>{const b=e.target.closest("[data-del]");if(b){cart=cart.filter(x=>x.id!==b.dataset.del);drawCart()}});
$("#loadMore").addEventListener("click",()=>loadProducts());
$("#cartOpen").onclick=openCart;$("#cartClose").onclick=closeCart;$("#shade").onclick=closeCart;$("#checkout").onclick=()=>{closeCart();$("#orderDialog").showModal()};$("#dialogClose").onclick=()=>$("#orderDialog").close();$("#year").textContent=new Date().getFullYear();
$("#orderForm").addEventListener("submit",async e=>{e.preventDefault();if(!cart.length)return;const btn=e.submitter;btn.disabled=true;$("#status").textContent="Надсилаємо заявку…";const data=Object.fromEntries(new FormData(e.currentTarget));data.items=cart.map(({id,name,price,qty})=>({id,name,price,qty}));data.total=cart.reduce((n,p)=>n+p.price*p.qty,0);try{const r=await fetch("/api/order",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});const j=await r.json();if(!r.ok)throw Error(j.error||"Не вдалося надіслати");$("#status").textContent="Заявку надіслано. Ми зв’яжемося для підтвердження.";cart=[];drawCart();e.currentTarget.reset()}catch(err){$("#status").textContent=err.message+" — оформлення замовлень ще налаштовується."}finally{btn.disabled=false}});
drawCats();drawProducts();drawCart();loadProducts(true);
