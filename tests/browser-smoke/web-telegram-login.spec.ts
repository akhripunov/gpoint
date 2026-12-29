import { test, expect } from '@playwright/test';

const post = {id:'post1',isReel:false,caption:'Example',publishedAt:null,likesCount:0,commentsCount:0,likedByMe:false,
  creator:{id:'creator1',slug:'example',displayName:'Example',bio:null,avatarUrl:null},media:[]};
const data = {kind:'feed',id:null,lang:'en',loginEnabled:true,analyticsContainerId:null,items:[post],nextCursor:null};

for (const viewport of [{width:1280,height:900},{width:390,height:844}]) {
  test.describe('Telegram web login '+viewport.width, () => {
    test.use({viewport});
    test.beforeEach(async ({page}) => {
      await page.route('**/web-login-test', route=>route.fulfill({contentType:'text/html',body:
        `<html><body><div id="showcase"></div><script id="showcase-data" type="application/json">${JSON.stringify(data)}</script><script type="module">import Refresh from '/@react-refresh';Refresh.injectIntoGlobalHook(window);window.__vite_plugin_react_preamble_installed__=true;window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;import('/src/web-entry.tsx');</script></body></html>`}));
      let liked=false;
      await page.route('http://127.0.0.1:5389/api/**', async route=>{
        const url=route.request().url();
        if(url.includes('/like')) liked=true;
        const body=url.includes('/auth/telegram-web')?{accessToken:'test-session'}:
          url.includes('/app-age/state')?{required:false}:
          url.includes('/showcase/comments/')?{items:[],nextCursor:null}:
          url.includes('/like')?{likedByMe:true,likesCount:1}:{...data,items:[{...post,likedByMe:liked,likesCount:liked?1:0}]};
        await route.fulfill({json:body});
      });
      await page.route('https://telegram.org/js/telegram-widget.js*', route=>route.fulfill({contentType:'application/javascript',body:
        "(()=>{const s=document.currentScript;const f=document.createElement('iframe');f.title='Log in with Telegram';f.srcdoc='<button>Log in with Telegram</button>';s.after(f);})();"}));
      await page.goto('/web-login-test');
    });
    test('analytics consent controls one event per Telegram click', async ({page}) => {
      await page.route('**/analytics-test*', route=>route.fulfill({contentType:'text/html',body:
        `<html><body><div id="showcase"></div><script id="showcase-data" type="application/json">${JSON.stringify({...data,kind:'model',model:post.creator,items:[],analyticsContainerId:'G-ABC1234567'})}</script><script type="module">import Refresh from '/@react-refresh';Refresh.injectIntoGlobalHook(window);window.__vite_plugin_react_preamble_installed__=true;window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;import('/src/web-entry.tsx');</script></body></html>`}));
      let requests=0;
      await page.route('https://www.googletagmanager.com/**',route=>{requests++;return route.fulfill({contentType:'application/javascript',body:''});});
      await page.goto('/analytics-test?token=private');
      await expect(page.getByRole('dialog',{name:'Website analytics'})).toBeVisible();
      expect(requests).toBe(0);
      await page.getByRole('button',{name:'Allow',exact:true}).click();
      await expect.poll(()=>requests).toBe(1);
      await expect(page.getByRole('dialog',{name:'Website analytics'})).toHaveCount(0);
      await expect(page.getByRole('link',{name:'Follow in Telegram'})).toBeVisible();
      await page.evaluate(()=>document.addEventListener('click',e=>{if((e.target as Element).closest('a[href^="https://t.me/"]'))e.preventDefault();},true));
      await page.getByRole('link',{name:'Follow in Telegram'}).click();
      await page.getByRole('link',{name:'Message'}).click();
      const events=await page.evaluate(()=>((window as any).dataLayer as any[]).filter(x=>x[0]==='event').map(x=>[x[1],x[2]]));
      expect(events.filter(x=>x[0]==='page_view')).toHaveLength(1);
      expect(events.filter(x=>x[0]==='telegram_follow_click')).toHaveLength(1);
      expect(events.filter(x=>x[0]==='telegram_message_click')).toHaveLength(1);
      expect(JSON.stringify(events)).not.toContain('private');
      await page.goto('/analytics-test?analytics=preferences');
      await expect(page.getByRole('dialog',{name:'Website analytics'})).toBeVisible();
      await page.getByRole('button',{name:'Decline',exact:true}).click();
      await expect.poll(()=>page.evaluate(()=>localStorage.getItem('gpoint.analytics.consent'))).toBe('denied');
      await page.reload();
      await expect(page.getByRole('dialog',{name:'Website analytics'})).toHaveCount(0);
      await expect(page.getByText('Analytics preferences')).toHaveCount(0);
    });
    test('model profile offers Telegram follow, message and share', async ({page}) => {
      await page.route('**/model-profile-test', route=>route.fulfill({contentType:'text/html',body:
        `<html><body><div id="showcase"></div><script id="showcase-data" type="application/json">${JSON.stringify({...data,kind:'model',model:post.creator,items:[]})}</script><script type="module">import Refresh from '/@react-refresh';Refresh.injectIntoGlobalHook(window);window.__vite_plugin_react_preamble_installed__=true;window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;import('/src/web-entry.tsx');</script></body></html>`}));
      await page.goto('/model-profile-test');
      await expect(page.getByRole('link',{name:'Follow in Telegram'})).toHaveAttribute('href','https://t.me/gpointappbot?startapp=model_example');
      await expect(page.getByRole('link',{name:'Message'})).toHaveAttribute('href','https://t.me/gpointappbot?startapp=message_example');
      await page.evaluate(()=>{Object.defineProperty(navigator,'share',{configurable:true,value:async (data:ShareData)=>{(window as any).sharedUrl=data.url;}});});
      await page.getByRole('button',{name:'Share model profile'}).click();
      await expect.poll(()=>page.evaluate(()=>(window as any).sharedUrl)).toBe('https://gpoint.one/model/example');
    });
    test('navigation has no dividing border', async ({page}) => {
      const nav=page.locator('.showcase-nav');
      await expect(nav).toHaveCSS('border-right-width','0px');
      await expect(nav).toHaveCSS('border-bottom-width','0px');
    });
    test('follow opens the selected model in Telegram', async ({page}) => {
      await expect(page.getByRole('link',{name:'Follow in Telegram'}))
        .toHaveAttribute('href','https://t.me/gpointappbot?startapp=model_example');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
    test('like and comment open widget, close and reopen, then resume', async ({page}) => {
      await page.getByRole('button',{name:'Like',exact:true}).click();
      await expect(page.locator('.telegram-login-widget iframe')).toBeVisible();
      await page.getByRole('button',{name:'Close',exact:true}).click();
      await page.getByRole('button',{name:'Comments',exact:true}).click();
      await expect(page.locator('.telegram-login-widget iframe')).toBeVisible();
      await page.evaluate(()=>window.onGPointTelegramAuth?.({id:123}));
      await expect(page.getByPlaceholder('Add a comment')).toBeVisible();
    });
    test('successful login resumes like', async ({page}) => {
      await page.getByRole('button',{name:'Like',exact:true}).click();
      await expect(page.locator('.telegram-login-widget iframe')).toBeVisible();
      await page.evaluate(()=>window.onGPointTelegramAuth?.({id:123}));
      await expect(page.getByRole('button',{name:'Like',exact:true})).toHaveAttribute('aria-pressed','true');
    });
    test('failed script can be retried', async ({page}) => {
      await page.unroute('https://telegram.org/js/telegram-widget.js*');
      await page.route('https://telegram.org/js/telegram-widget.js*',route=>route.abort());
      await page.getByRole('button',{name:'Like',exact:true}).click();
      await expect(page.getByRole('alert')).toContainText('could not load');
      await page.unroute('https://telegram.org/js/telegram-widget.js*');
      await page.route('https://telegram.org/js/telegram-widget.js*', route=>route.fulfill({contentType:'application/javascript',body:
        "(()=>{const s=document.currentScript;const f=document.createElement('iframe');f.title='Log in with Telegram';s.after(f);})();"}));
      await page.getByRole('button',{name:'Try again'}).click();
      await expect(page.locator('.telegram-login-widget iframe')).toBeVisible();
    });
  });
}
