// Учебная модель варианта 9. Данные существуют только до остановки сервера.
const http = require('node:http');
const fs = require('node:fs');
const {randomUUID} = require('node:crypto');
const catalog = [
  ['Блокнот',9000,'stationery'],['Лампа',100000,'home'],['Рюкзак',200000,'acc'],
  ['Мышка',199999,'acc'],['Клавиатура',333333,'tech'],['Термокружка',150000,'home'],
  ['Ручка',10000,'stationery'],['Колонка',300000,'tech'],['Кабель',40000,'acc'],['Папка',10001,'stationery']
].map(([name,price,category_id],i)=>({id:'p'+String(i+1).padStart(2,'0'),name,price,category_id,stock:30}));
let products,cart,orders;
function empty(){return {items:[],subtotal:0,discount:0,delivery:0,total:0}}
function reset(){products=structuredClone(catalog);cart=empty();orders=[]}
function price(){
  cart.subtotal=cart.items.reduce((s,i)=>s+i.line_total,0);
  const net=cart.subtotal-cart.discount;
  cart.delivery=net && net<300000?30000:0;
  cart.total=net+cart.delivery;
}
reset();
const sessions=new Set();
http.createServer(async(req,res)=>{
  if(!req.url.startsWith('/api/v1/')){
    res.setHeader('Content-Type','text/html; charset=utf-8');
    return res.end(fs.readFileSync(__dirname+'/index.html'));
  }
  const send=(data,status=200)=>{
    res.writeHead(status,{'Content-Type':'application/json'});
    res.end(JSON.stringify(data));
  };
  let raw='';
  for await(const part of req) raw+=part;
  let body;
  try{body=JSON.parse(raw||'{}')}catch{return send({},400)}
  const path=req.url.slice(7);
  if(path==='/auth/login'){
    if(!body.username||!body.group)return send({},400);
    const access_token=randomUUID();
    sessions.add(access_token);
    return send({access_token});
  }
  const token=req.headers.authorization?.slice(7);
  if(!sessions.has(token))return send({},401);
  switch(path){
    case '/auth/logout': sessions.delete(token);return send({},204);
    case '/workspace/reset': if(body.confirm!==true)return send({},400);reset();return send({},204);
    case '/products':return send(products);
    case '/categories':return send([{id:'acc',name:'Аксессуары'}]);
    case '/cart':return send(cart);
    case '/cart/items':{
      const p=products.find(x=>x.id===body.product_id);
      const old=cart.items.find(i=>i.product_id===p?.id);
      const quantity=body.quantity+(old?.quantity||0);
      if(!p||!Number.isInteger(quantity)||quantity<1||quantity>p.stock)return send({message:'Недостаточно товара'},409);
      const item={product_id:p.id,name:p.name,quantity,price:p.price,line_total:p.price*quantity};
      if(old)Object.assign(old,item);else cart.items.push(item);
      price();return send(cart);
    }
    case '/cart/promo':
      if(body.code!=='STUDENT10'||cart.subtotal<200000)return send({},400);
      // ЛР4, BUG-05. Повторно вычитается 10% от остатка.
      cart.discount+=Math.round((cart.subtotal-cart.discount)/10);
      price();return send(cart);
    case '/orders':
      if(req.method==='GET')return send(orders);
      if(!cart.items.length||!body.address?.trim()||!body.recipient?.trim())return send({},400);
      const order={...cart,id:randomUUID(),recipient:body.recipient,address:body.address};
      for(const item of order.items){
        products.find(p=>p.id===item.product_id).stock-=item.quantity;
        item.quantity=1; // ЛР4, BUG-11. Стоимость строки остаётся прежней.
      }
      orders.push(order);cart=empty();return send(order,201);
    default:
      const found=orders.find(o=>path==='/orders/'+o.id);
      return found?send(found):send({},404);
  }
}).listen(4179,'127.0.0.1');
