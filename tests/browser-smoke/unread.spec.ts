import {expect,test,type Page} from '@playwright/test';
import {installMiniAppBrowserMocks} from './miniapp-mocks';

async function unreadFixture(page:Page, options:{count?:number;other?:number;long?:boolean;failReads?:number;staleInbox?:boolean;chunked?:boolean;telegramActive?:boolean}={}) {
  const {errors}=await installMiniAppBrowserMocks(page,{chatHistoryAccepted:true,telegramActive:options.telegramActive});
  const count=options.count??2;
  const rows=Array.from({length:count},(_,i)=>({id:`2396112c-8425-440b-890a-${String(i).padStart(12,'0')}`,role:'assistant',text:`Incoming ${i} ${options.long?'Long visible text. '.repeat(90):''}`,occurredAt:new Date().toISOString(),incomingReadAt:null as string|null}));
  const state={cursors:[] as Array<string|undefined>,summaryCalls:0,inboxCalls:0,reads:[] as string[][],failReads:options.failReads??0,holdNext:false,held:false,release:()=>{},hidden:false,other:options.other??0};
  await page.route('http://127.0.0.1:5399/messages**',async route=>{
    if(route.request().method()==='OPTIONS'){await route.fallback();return;}
    const path=new URL(route.request().url()).pathname;
    const headers={'access-control-allow-origin':'http://127.0.0.1:5389','access-control-allow-credentials':'true'};
    const n=rows.filter(r=>r.role==='assistant'&&r.incomingReadAt===null).length;
    let data:any;let status=200;
    if(path==='/messages/unread'){
      state.summaryCalls++;data={totalUnread:n+state.other,items:[...(n?[{creatorId:'browser-smoke-model-id',unreadCount:n}]:[]),...(state.other?[{creatorId:'other',unreadCount:state.other}]:[])]};
      if(state.holdNext){state.holdNext=false;state.held=true;await new Promise<void>(resolve=>{state.release=resolve;});}
    }else if(path==='/messages/state')data={enabled:true,chatHistory:true,onboardingCompleted:true,disclosureRequired:false,longTermMemory:false,memoryOptIn:false,aiAvailable:true};
    else if(path==='/messages'){state.inboxCalls++;data={items:[{creator:{id:'browser-smoke-model-id',slug:'models_hub',displayName:'Models Hub',avatarUrl:null,verified:true},lastMessagePreview:'Incoming',lastMessageRole:'assistant',lastMessageAt:new Date().toISOString(),unreadCount:options.staleInbox?count:n}],nextCursor:null};}
    else if(path.endsWith('/read')){
      const body=route.request().postDataJSON();
      const ids: string[] = body.messageIds ?? [];
      const anchor = body.throughMessageId as string | undefined;
      state.reads.push(ids.length ? ids : [anchor!]); state.cursors.push(body.cursor);
      if(state.failReads-->0){status=503;data={code:'MESSAGES_TEMPORARILY_UNAVAILABLE'};}
      else if(ids.length){for(const row of rows) if(ids.includes(row.id) && row.role==='assistant') row.incomingReadAt=new Date().toISOString();data={acknowledgedMessageIds:ids};}
      else {const end=rows.findIndex(row=>row.id===anchor);if(end<0){status=404;data={code:'NOT_FOUND'};}else if(options.chunked&&!body.cursor){data={throughMessageId:anchor,complete:false,nextCursor:'signed-next'};}
      else {for(const row of rows.slice(0,end+1))if(row.role==='assistant')row.incomingReadAt=new Date().toISOString();data={throughMessageId:anchor,complete:true,nextCursor:null};}}
    }else if(path==='/messages/creator/browser-smoke-model-id'){
      const cursor=new URL(route.request().url()).searchParams.get('cursor');
      const end=cursor?Number(cursor):rows.length;const start=Math.max(0,end-50);
      data={creator:{id:'browser-smoke-model-id',slug:'models_hub',displayName:'Models Hub'},items:rows.slice(start,end),nextCursor:start?String(start):null,unreadCount:n};
    }
    else{await route.fallback();return;}
    try{await route.fulfill({status,headers,contentType:'application/json',body:JSON.stringify(data)});}catch(error){if(!route.request().failure())throw error;}
  });
  return {state,rows,errors};
}

test('unread count updates outside Messages and background polling pauses',async({page})=>{
  const {state}=await unreadFixture(page,{count:1});
  await page.goto('/');await expect(page.locator('.bottom-nav .messages-unread-badge')).toHaveText('1');
  await page.clock.install();
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});document.dispatchEvent(new Event('visibilitychange'));});
  const calls=state.summaryCalls;
  await page.clock.fastForward(12000);expect(state.summaryCalls).toBe(calls);
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));});
  await expect.poll(()=>state.summaryCalls).toBeGreaterThan(calls);
  expect(state.reads).toEqual([]);
});

test('jumping to latest acknowledges the whole incoming prefix including unloaded rows',async({page})=>{
  const {state,rows}=await unreadFixture(page,{count:120,long:true});
  await page.goto('/messages/models_hub');
  await expect(page.getByText('New messages',{exact:true})).toBeVisible();
  expect(rows.at(-1)!.incomingReadAt).toBeNull();
  await page.getByRole('button',{name:'Jump to latest message'}).click();
  await expect.poll(()=>rows.filter(row=>row.incomingReadAt===null).length).toBe(0);
  expect(state.reads.some(ids=>ids.includes(rows.at(-1)!.id))).toBe(true);
});

test('jumping to latest follows server continuation before clearing badges',async({page})=>{
  const {state,rows}=await unreadFixture(page,{count:270,long:true,chunked:true});
  await page.goto('/messages/models_hub');
  await expect(page.getByText('New messages',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Jump to latest message'}).click();
  await expect.poll(()=>rows.filter(row=>row.incomingReadAt===null).length).toBe(0);
  expect(state.cursors).toContain('signed-next');
});

test('an outgoing final message is a valid jump boundary',async({page})=>{
  const {state,rows}=await unreadFixture(page,{count:5,long:true});
  rows[4].role='user';
  await page.goto('/messages/models_hub');
  await expect(page.getByText('New messages',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Jump to latest message'}).click();
  await expect.poll(()=>rows[0].incomingReadAt).not.toBeNull();
  expect(state.reads.some(ids=>ids.includes(rows[4].id))).toBe(true);
  expect(rows[4].incomingReadAt).toBeNull();
});

test('scrolling up prevents acknowledgement of a new arrival until returning to the bottom',async({page})=>{
  const {state,rows}=await unreadFixture(page,{count:12,long:true});
  await page.goto('/messages/models_hub');
  await expect.poll(()=>state.reads.length).toBeGreaterThan(0);
  const history=page.locator('.chat-history');
  await history.evaluate(el=>{el.scrollTop=0;});
  await page.waitForTimeout(200);
  const newRow={...rows[0],id:'2396112c-8425-440b-890a-999999999999',text:'New arrival',occurredAt:new Date(Date.now()+1000).toISOString(),incomingReadAt:null};
  rows.push(newRow);
  await expect(page.getByText('New arrival')).toBeAttached({timeout:8000});
  expect(newRow.incomingReadAt).toBeNull();
  await history.evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect.poll(()=>newRow.incomingReadAt).not.toBeNull();
});

test('hidden chat does not acknowledge messages and read failures retry without clearing early',async({page})=>{
  const {state,rows}=await unreadFixture(page,{count:1,failReads:1});
  await page.addInitScript(()=>Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'}));
  await page.goto('/messages/models_hub');
  await expect(page.getByRole('textbox',{name:'Message'})).toBeVisible();
  expect(state.reads).toEqual([]);
  await page.evaluate(()=>{Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});document.dispatchEvent(new Event('visibilitychange'));});
  await expect.poll(()=>state.reads.length).toBe(1);
  expect(rows[0].incomingReadAt).toBeNull();
  await expect.poll(()=>rows[0].incomingReadAt,{timeout:7000}).not.toBeNull();
  expect(state.reads).toHaveLength(2);
});

test('active Telegram WebView opens history and reads visible messages even when document is hidden',async({page})=>{
  const {state,rows}=await unreadFixture(page,{count:3,telegramActive:true});
  await page.addInitScript(()=>Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'}));
  await page.goto('/messages/models_hub');
  await expect(page.getByText('New messages',{exact:true})).toBeVisible();
  await expect.poll(()=>state.reads.length).toBeGreaterThan(0);
  await expect.poll(()=>rows[0].incomingReadAt).not.toBeNull();
});

test('inactive Telegram WebView keeps messages unread until activated',async({page})=>{
  const {state,rows}=await unreadFixture(page,{count:3,telegramActive:false});
  await page.addInitScript(()=>Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'}));
  await page.goto('/messages/models_hub');
  await expect(page.getByText('New messages',{exact:true})).toBeVisible();
  expect(state.reads).toEqual([]);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('test:telegram-activity',{detail:true})));
  await expect.poll(()=>rows[0].incomingReadAt).not.toBeNull();
});

test('Telegram deactivation stops read receipts even when the document is visible',async({page})=>{
  const {state,rows}=await unreadFixture(page,{count:3,long:true,telegramActive:false});
  await page.goto('/messages/models_hub');
  await expect(page.getByText('New messages',{exact:true})).toBeVisible();
  expect(state.reads).toEqual([]);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('test:telegram-activity',{detail:true})));
  await expect.poll(()=>rows[0].incomingReadAt).not.toBeNull();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('test:telegram-activity',{detail:false})));
  const reads=state.reads.length;
  await page.locator('.chat-history').evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await page.waitForTimeout(500);
  expect(state.reads).toHaveLength(reads);
  expect(rows.at(-1)!.incomingReadAt).toBeNull();
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('test:telegram-activity',{detail:true})));
  await expect.poll(()=>rows.at(-1)!.incomingReadAt).not.toBeNull();
});

test('a browser reporting hidden can load history without marking it read',async({page})=>{
  const {state}=await unreadFixture(page,{count:3});
  await page.addInitScript(()=>Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'}));
  await page.goto('/messages/models_hub');
  await expect(page.getByText('New messages',{exact:true})).toBeVisible();
  await page.waitForTimeout(500);
  expect(state.reads).toEqual([]);
});

test('active Telegram refreshes unread counts while document is hidden and stops when deactivated',async({page})=>{
  const {state}=await unreadFixture(page,{count:3,telegramActive:true});
  await page.addInitScript(()=>Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'}));
  await page.goto('/messages');
  await expect.poll(()=>state.summaryCalls,{timeout:8000}).toBeGreaterThan(1);
  await page.evaluate(()=>window.dispatchEvent(new CustomEvent('test:telegram-activity',{detail:false})));
  const calls=state.summaryCalls;
  await page.waitForTimeout(3500);
  expect(state.summaryCalls).toBe(calls);
});

test('late polling response cannot restore a badge after a successful read',async({page})=>{
  const {state}=await unreadFixture(page,{count:1});
  await page.goto('/messages');await expect(page.locator('.bottom-nav .messages-unread-badge')).toHaveText('1');
  await page.clock.install();state.holdNext=true;await page.clock.fastForward(3500);
  await expect.poll(()=>state.held).toBe(true);
  const heldCalls=state.summaryCalls;await page.clock.fastForward(9000);expect(state.summaryCalls).toBe(heldCalls);
  await page.getByRole('button',{name:/Models Hub/}).click();
  await page.clock.fastForward(1000);await expect.poll(()=>state.reads.length).toBe(1);
  await page.getByRole('button',{name:'Back to messages'}).click();
  await expect(page.locator('.bottom-nav .messages-unread-badge')).toHaveCount(0);
  state.release();
  await page.clock.fastForward(3500);
  await expect(page.locator('.bottom-nav .messages-unread-badge')).toHaveCount(0);
});

test('authoritative zero summary overrides a stale Inbox snapshot',async({page})=>{
  const {state}=await unreadFixture(page,{count:1,staleInbox:true});
  await page.goto('/messages');await expect(page.locator('.bottom-nav .messages-unread-badge')).toHaveText('1');
  await page.getByRole('button',{name:/Models Hub/}).click();await expect.poll(()=>state.reads.length).toBe(1);
  await page.getByRole('button',{name:'Back to messages'}).click();
  await expect(page.locator('.messages-thread .messages-unread-badge')).toHaveCount(0);
});

for(const [width,height] of [[390,844],[360,800],[393,852],[430,932]])test(`unread 99+ badge remains accessible and unclipped at ${width}px`,async({page})=>{
  await page.setViewportSize({width,height});const {errors}=await unreadFixture(page,{count:100});
  await page.goto('/messages');await expect(page.locator('.bottom-nav .messages-unread-badge')).toHaveText('99+');
  await expect(page.locator('.bottom-nav').getByRole('button',{name:'Messages, 100 unread messages'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  for(const badge of await page.locator('.messages-unread-badge').all()){
    const box=await badge.boundingBox();expect(box).not.toBeNull();expect(box!.x).toBeGreaterThanOrEqual(0);expect(box!.x+box!.width).toBeLessThanOrEqual(width);
  }
  await expect(page).toHaveTitle(/GPoint/);
  await expect(page.locator('vite-error-overlay')).toHaveCount(0);expect(errors).toEqual([]);
  await page.screenshot({path:`test-results/browser-smoke/unread-${width}-99plus.png`});
});

test('account change cancels pending old-owner summary in a mounted provider',async({page})=>{
  let oldStarted=false;let release=()=>{};let newCalls=0;
  await page.route('http://127.0.0.1:5399/auth/browser',route=>route.fulfill({headers:{'access-control-allow-origin':'http://127.0.0.1:5389','access-control-allow-headers':'authorization,content-type'},contentType:'application/json',body:JSON.stringify({accessToken:route.request().postDataJSON()?.testKey==='2'?'token-b':'token-a'})}));
  await page.route('http://127.0.0.1:5399/me',route=>route.fulfill({headers:{'access-control-allow-origin':'http://127.0.0.1:5389','access-control-allow-headers':'authorization,content-type'},contentType:'application/json',body:JSON.stringify({id:'fixture'})}));
  await page.route('http://127.0.0.1:5399/messages/unread',async route=>{
    if(route.request().method()==='OPTIONS'){await route.fulfill({status:204,headers:{'access-control-allow-origin':'http://127.0.0.1:5389','access-control-allow-headers':'authorization,content-type'}});return;}
    const old=route.request().headers().authorization==='Bearer token-a';
    if(old){oldStarted=true;await new Promise<void>(resolve=>{release=resolve;});}else newCalls++;
    try{await route.fulfill({headers:{'access-control-allow-origin':'http://127.0.0.1:5389'},contentType:'application/json',body:JSON.stringify({totalUnread:old?99:2,items:[{creatorId:old?'old':'new',unreadCount:old?99:2}]})});}catch(error){if(!route.request().failure())throw error;}
  });
  const harness='/@fs'+process.cwd()+'/tests/browser-smoke/unread-harness.tsx';
  await page.route('**/unread-provider-harness',route=>route.fulfill({contentType:'text/html',body:`<div id="root"></div><script type="module">import RefreshRuntime from "/@react-refresh"; RefreshRuntime.injectIntoGlobalHook(window); window.$RefreshReg$=()=>{}; window.$RefreshSig$=()=>type=>type; window.__vite_plugin_react_preamble_installed__=true;</script><script type="module" src="${harness}"></script>`}));
  await page.goto('/unread-provider-harness');await expect.poll(()=>oldStarted).toBe(true);
  await page.getByRole('button',{name:'Switch account'}).click();await expect(page.getByLabel('unread owner')).toHaveText('account-b:2');
  await page.evaluate(()=>{const seen:string[]=[];Object.assign(window,{unreadOwnerSeen:seen});new MutationObserver(()=>seen.push(document.querySelector('output')!.textContent!)).observe(document.querySelector('output')!,{subtree:true,childList:true,characterData:true});});
  release();await page.waitForTimeout(100);await expect(page.getByLabel('unread owner')).toHaveText('account-b:2');
  expect(await page.evaluate(()=>(window as any).unreadHarnessClient.getQueryData(['messages-unread','account-a']))).toBeUndefined();
  const calls=newCalls;await page.clock.install();await page.clock.fastForward(3500);await expect.poll(()=>newCalls).toBeGreaterThan(calls);
  expect(await page.evaluate(()=>(window as any).unreadOwnerSeen.some((text:string)=>text.includes('99')))).toBe(false);
});

test('first summary reconciles an Inbox snapshot taken before a new incoming dialogue',async({page})=>{
  await installMiniAppBrowserMocks(page,{chatHistoryAccepted:true});let calls=0;
  await page.route('http://127.0.0.1:5399/messages',async route=>{
    if(route.request().method()==='OPTIONS'){await route.fallback();return;}
    calls++;await route.fulfill({headers:{'access-control-allow-origin':'http://127.0.0.1:5389'},contentType:'application/json',body:JSON.stringify({items:calls===1?[]:[{creator:{id:'browser-smoke-model-id',slug:'models_hub',displayName:'Models Hub',verified:true},lastMessagePreview:'New arrival',lastMessageRole:'assistant',lastMessageAt:new Date().toISOString(),unreadCount:1}],nextCursor:null})});
  });
  await page.route('http://127.0.0.1:5399/messages/unread',async route=>{
    if(route.request().method()==='OPTIONS'){await route.fallback();return;}
    await expect.poll(()=>calls).toBeGreaterThan(0);
    await route.fulfill({headers:{'access-control-allow-origin':'http://127.0.0.1:5389'},contentType:'application/json',body:JSON.stringify({totalUnread:1,items:[{creatorId:'browser-smoke-model-id',unreadCount:1}]})});
  });
  await page.goto('/messages');await expect(page.locator('.bottom-nav .messages-unread-badge')).toHaveText('1');
  await expect(page.getByRole('button',{name:/Models Hub/})).toBeVisible();
});

test('reading one conversation leaves other conversation badges unchanged', async ({page}) => {
  const { rows, state } = await unreadFixture(page, { count: 8, other: 7, long: true });
  await page.goto('/messages');
  await expect(page.locator('.bottom-nav .messages-unread-badge')).toHaveText('15');
  await page.getByRole('button', { name: /Models Hub/ }).click();
  await expect(page.getByText('New messages', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Jump to latest message' }).click();
  await expect.poll(() => rows.filter(row => row.incomingReadAt === null).length).toBe(0);
  await page.getByRole('button', { name: 'Back to messages' }).click();
  await expect(page.locator('.bottom-nav .messages-unread-badge')).toHaveText('7');
  expect(state.other).toBe(7);
});
