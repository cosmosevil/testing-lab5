import { test, expect, Page, APIRequestContext } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';

const api = '/api/v1';
const username = process.env.STUDENT_NAME!;
const group = process.env.STUDENT_GROUP!;
const code = 'STUDENT10';
const shipping = { recipient: 'Иван Иванов', address: 'Москва, ул. Тестовая, д. 9' };
type Product = { id: string | number, name: string, price: number, stock: number, category_id: string | number };
let products: Product[], bag: Product;
let headers: Record<string,string>;
let client: APIRequestContext;

async function call(path: string, method = 'GET', data?: object) {
  const r = await client.fetch(api + path, { method, data, headers, timeout: 10000 });
  expect(r.status(), method + ' ' + path).toBe(path === '/orders' && method === 'POST' ? 201 :
    path === '/workspace/reset' ? 204 : 200);
  if (r.status() !== 204) return r.json();
}
function list(data: any, key: string) {
  const rows = Array.isArray(data) ? data : data[key] ?? data.items;
  expect(Array.isArray(rows), key).toBe(true);
  return rows;
}
const button = (p: Page, name: RegExp) => p.getByRole('button', { name });
const nav = (p: Page, name: RegExp) => p.getByRole('link', {name}).or(button(p,name));
const loginField = (p: Page) => p.getByLabel(/фио|фамилия/i).or(p.locator('input[name=username]'));
async function login(p: Page) {
  await loginField(p).fill(username);
  await p.getByLabel(/группа/i).or(p.locator('input[name=group]')).fill(group);
  await button(p,/войти/i).click();
  await expect(nav(p,/выйти/i)).toBeVisible();
}
async function logout(p: Page) {
  await nav(p,/выйти/i).click();
  await expect(loginField(p)).toBeVisible();
}
test.beforeEach(async ({page, request}, info) => {
  if (!username || !group) throw Error('Задайте STUDENT_NAME и STUDENT_GROUP');
  await page.goto('/', {timeout: 12000});
  await expect(loginField(page)).toBeVisible();
  if (info.title.startsWith('T01')) return;
  client = request;
  headers = {};
  const auth = await call('/auth/login','POST',{username, group});
  expect(!!auth.access_token).toBe(true);
  headers = { Authorization: 'Bearer ' + auth.access_token };
  if (!process.env.CI) {
    await mkdir('private', {recursive:true});
    const snapshot = { products: await call('/products'), cart: await call('/cart'), orders: await call('/orders') };
    await writeFile('private/before-'+Date.now()+'.json',JSON.stringify(snapshot),{flag:'wx'});
  } else if (process.env.STORE_MODEL !== '1' && process.env.RESET_READY !== 'yes') {
    throw Error('Сначала сохраните исходные данные локально и установите RESET_READY=yes');
  }
  await call('/workspace/reset','POST',{confirm:true});
  products = list(await call('/products'),'products');
  bag = products.find(x => /^рюкзак$/i.test(x.name))!;
  expect(bag).toBeDefined();
  expect(bag.price).toBe(200000);
  expect(bag.stock).toBeGreaterThanOrEqual(2);
});

test('T01 Вход, отображение профиля и выход', async ({page}) => {
  await expect(button(page,/войти/i)).toHaveText('Учебная ошибка');
  await login(page);
  for (const value of [username, group])
    expect(await page.getByText(value,{exact:false}).count() > 0 &&
      await page.getByText(value,{exact:false}).first().isVisible(), 'Видимость данных профиля').toBe(true);
  await logout(page);
});

const cards = (p:Page) => p.locator('[data-testid="product-card"],article:has(a[href*="/products/"])');
async function catalog(p:Page, expected:Product[]) {
  const ids = expected.map(x=>String(x.id)).sort();
  await expect.poll(async()=>cards(p).evaluateAll(nodes=>nodes.map(n=>
    n.getAttribute('data-product-id') ?? n.querySelector('a[href*="/products/"]')?.getAttribute('href')?.split('/').pop()
  ).sort())).toEqual(ids);
}
test('T02 Поиск «ка» во всех категориях и в аксессуарах',async({page})=>{
  const categories = list(await call('/categories'),'categories');
  const category = categories.find((x:any)=>/^аксессуары$/i.test(x.name));
  expect(category).toBeDefined();
  const all = products.filter(x=>x.name.toLowerCase().includes('ка'));
  const subset = all.filter(x=>x.category_id===category.id);
  await login(page);
  await catalog(page,products);
  await page.getByPlaceholder(/поиск|название/i).or(page.getByRole('searchbox')).fill('ка');
  await catalog(page,all);
  await page.getByRole('combobox',{name:/категор/i}).selectOption({label:category.name});
  await catalog(page,subset);
});

async function change(p:Page,path:string, action:()=>Promise<void>) {
  const response = p.waitForResponse(r=>new URL(r.url()).pathname===api+path && r.request().method()==='POST');
  await action();
  return response;
}
async function add(p:Page,n:number) {
  await cards(p).filter({has:p.getByText(bag.name,{exact:true})}).getByRole('link').click();
  await p.getByRole('spinbutton').fill(String(n));
}
async function two(p:Page) {
  await login(p);
  await add(p,2);
  const r=await change(p,'/cart/items',()=>button(p,/в корзину/i).click());
  expect(r.status()).toBe(200);
  await nav(p,/^корзина/i).click();
  await cart(p,0);
}
function money(n:number) {
  const rub=String(n/100).replace(/\B(?=(\d{3})+(?!\d))/g,'\\s*');
  return new RegExp('(?:^|[^\\d])'+rub+'(?:[.,]00)?\\s*(?:₽|руб)','i');
}
async function totals(p:Page,discount:number) {
  for(const [label,n] of [[/сумма товаров|стоимость товаров|подытог/i,400000],
    [/^скидка/i,discount],[/^доставка/i,0],[/^итого|к оплате/i,400000-discount]] as const) {
    const row=p.getByText(label).locator('..');
    await expect.soft(row, {timeout:1500}).toContainText(label.source.includes('доставка') ? /бесплатно|(?:^|\D)0(?:[.,]00)?\s*₽/i : money(n));
  }
}
async function line(p:Page) {
  const row=p.locator('tr, [data-testid="cart-item"], [data-testid="order-item"], article')
    .filter({has:p.getByText(bag.name,{exact:true})});
  await expect(row).toHaveCount(1);
  await expect(row.getByText(money(200000))).toBeVisible();
  await expect(row.getByText(money(400000))).toBeVisible();
  const qty=row.getByRole('spinbutton');
  if(await qty.count()) await expect(qty).toHaveValue('2');
  else await expect.soft(row.getByText(/количество/i),{timeout:1500}).toHaveText(/количество\s*:?\s*2$/i);
}
async function cart(p:Page,discount:number) {
  const c=await call('/cart');
  console.log('Корзина, коп.',c.subtotal,c.discount,c.delivery,c.total);
  expect.soft(c).toMatchObject({subtotal:400000,discount,delivery:0,total:400000-discount,
    items:[{product_id:bag.id,quantity:2}]});
  await line(p);
  await totals(p,discount);
}
async function promo(p:Page) {
  await p.getByPlaceholder(/промокод/i).or(p.getByLabel(/промокод/i)).fill(code);
  const r=await change(p,'/cart/promo',()=>button(p,/применить/i).click());
  expect.soft(r.status()).toBe(200);
  await cart(p,40000);
}
test('T03 Повторный STUDENT10 не увеличивает скидку',async({page})=>{
  await two(page);
  await test.step('Первое применение',()=>promo(page));
  await test.step('Повторное применение',()=>promo(page));
  await page.reload();
  await cart(page,40000);
});
test('T04 Превышение остатка из карточки при непустой корзине',async({page})=>{
  await call('/cart/items','POST',{product_id:bag.id,quantity:1});
  const before=await call('/cart'), orders=await call('/orders');
  await login(page);
  await add(page,bag.stock+1);
  const submit=button(page,/в корзину/i);
  const invalid=await page.getByRole('spinbutton').evaluate((e:HTMLInputElement)=>!e.validity.valid);
  if(await submit.isDisabled() || invalid) {
    console.log('Ограничение формы');
    if(await submit.isEnabled()) await submit.click();
  } else {
    const r=await change(page,'/cart/items',()=>submit.click());
    console.log('HTTP',r.status());
    expect.soft([400,409,422]).toContain(r.status());
    await expect.soft(page.getByText(/недостаточно|превыш|не хватает/i)).toBeVisible();
  }
  expect.soft(await call('/cart')).toEqual(before);
  expect(await call('/orders')).toEqual(orders);
});
async function details(p:Page,id:string) {
  await nav(p,/заказы|история/i).click();
  await p.locator('a[href$="/orders/'+id+'"]').click();
  await expect(p).toHaveURL(new RegExp('/orders/'+id+'$'));
  await line(p);
  await totals(p,40000);
  expect.soft(await call('/orders/'+id)).toMatchObject({discount:40000,delivery:0,total:360000,
    items:[{product_id:bag.id,quantity:2,price:200000}]});
}
test('T05 Покупка двух рюкзаков со скидкой и очистка корзины',async({page})=>{
  await two(page);
  await promo(page);
  await button(page,/оформить/i).click();
  await page.getByLabel(/получатель/i).fill(shipping.recipient);
  await page.getByLabel(/адрес/i).fill(shipping.address);
  const r=await change(page,'/orders',()=>button(page,/подтвердить|оформить заказ/i).click());
  expect(r.status()).toBe(201);
  const {id}=await r.json();
  expect(id).toBeDefined();
  await nav(page,/^корзина/i).click();
  await expect(page.getByText(/корзина пуста/i)).toBeVisible();
  expect((await call('/cart')).items).toHaveLength(0);
  await details(page,id);
});
test('T06 Скидка и число заказов после повторного входа',async({page})=>{
  await call('/cart/items','POST',{product_id:bag.id,quantity:2});
  await call('/cart/promo','POST',{code});
  const {id}=await call('/orders','POST',shipping);
  expect(id).toBeDefined();
  const initial=await call('/orders/'+id);
  await login(page);
  await nav(page,/заказы|история/i).click(); await page.locator('a[href$="/orders/'+id+'"]').click(); await totals(page,40000);
  await logout(page);
  await login(page);
  await nav(page,/заказы|история/i).click();
  await expect(page.locator('a[href*="/orders/"]')).toHaveCount(1);
  expect(list(await call('/orders'),'orders')).toHaveLength(1);
  await page.locator('a[href$="/orders/'+id+'"]').click();
  await totals(page,40000);
  expect(await call('/orders/'+id)).toEqual(initial);
});
