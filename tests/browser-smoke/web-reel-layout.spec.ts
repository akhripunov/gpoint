import { test, expect } from '@playwright/test';

const creator = { id:'creator', slug:'example', displayName:'Example', bio:null, avatarUrl:null };
const reel = { id:'reel', isReel:true, caption:null, publishedAt:null, likesCount:0, commentsCount:0,
  likedByMe:false, creator, media:[{id:'video',kind:'VIDEO',width:720,height:1280,readUrl:'/fixture-reel.webm'}] };
const photo = { ...reel, id:'photo', isReel:false, media:[{id:'photo',kind:'IMAGE',width:960,height:1280,readUrl:'/fixture-photo.jpg'}] };

for (const viewport of [{width:360,height:800},{width:390,height:844},{width:393,height:852},{width:430,height:932},{width:1440,height:900}]) {
  test.describe(`web Reel layout ${viewport.width}`, () => {
    test.use({viewport});
    test('Reels use a dedicated swipe viewer while Feed stays unchanged', async ({page}) => {
      await page.route('**/web-layout-test*', route => {
        const kind = new URL(route.request().url()).searchParams.get('kind') === 'reels' ? 'reels' : 'feed';
        const data = {kind,id:null,lang:'en',loginEnabled:false,analyticsContainerId:null,items:kind==='feed'?[reel,photo]:[reel,{...reel,id:'reel-2'}],nextCursor:null};
        return route.fulfill({contentType:'text/html',body:`<html><body><div id="showcase"></div><script id="showcase-data" type="application/json">${JSON.stringify(data)}</script><script type="module">import Refresh from '/@react-refresh';Refresh.injectIntoGlobalHook(window);window.__vite_plugin_react_preamble_installed__=true;window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;import('/src/web-entry.tsx');</script></body></html>`});
      });
      await page.route('**/fixture-reel.webm', route => route.fulfill({contentType:'video/webm',path:'tests/browser-smoke/fixtures/profile-preview.webm'}));
      await page.route('**/fixture-photo.jpg', route => route.fulfill({contentType:'image/jpeg',path:'design/assets/creator-profile/post-01.jpg'}));
      await page.goto('/web-layout-test?kind=feed');
      const feedVideo = page.locator('.showcase-feed .post-media video');
      await expect(feedVideo).toBeVisible();
      const feedBox = await feedVideo.boundingBox();
      await expect(page.locator('.showcase-feed img')).toBeVisible();
      await page.goto('/web-layout-test?kind=reels');
      const viewer = page.locator('.showcase-reels');
      const videos = viewer.locator('video');
      await expect(videos).toHaveCount(2);
      await expect.poll(() => videos.first().evaluate((v:HTMLVideoElement) => !v.paused && v.muted && v.playsInline)).toBe(true);
      await expect(videos.first()).toHaveCSS('object-fit','cover');
      await expect(viewer.locator('.reel-resume')).toHaveCount(0);
      const viewerBox=(await viewer.boundingBox())!;
      const reelBox=(await videos.first().boundingBox())!;
      expect(reelBox.height).toBeCloseTo(viewerBox.height,0);
      expect(reelBox.height).toBeGreaterThan(feedBox!.height);
      await expect(viewer.getByRole('button',{name:'Like'}).first()).toBeVisible();
      await expect(viewer.getByRole('button',{name:'Comments'}).first()).toBeVisible();
      await expect(viewer.getByRole('button',{name:'Share'}).first()).toBeVisible();
      if (process.env.REELS_EVIDENCE && viewport.width === 390) await page.screenshot({path:'/private/tmp/gpoint-reels-viewer-evidence/web-390.png'});
      await viewer.locator('summary').first().click();
      await expect(viewer.getByRole('button',{name:'Report'}).first()).toBeVisible();
      await viewer.locator('summary').first().click();
      if (viewport.width >= 1100) {
        // Scrolling beside the video should advance the viewer as well.
        const cardBox = (await viewer.locator('.reel-card').first().boundingBox())!;
        await page.mouse.move(cardBox.x - 20, cardBox.y + cardBox.height / 2);
        await page.mouse.wheel(0, 900);
        await expect.poll(() => viewer.evaluate((el:HTMLElement) => el.scrollTop)).toBeGreaterThan(0);
        await page.mouse.wheel(0, -900);
        await expect.poll(() => viewer.evaluate((el:HTMLElement) => el.scrollTop)).toBe(0);
      }
      await viewer.evaluate((el:HTMLElement)=>el.scrollTo(0,el.clientHeight));
      await expect.poll(()=>videos.nth(1).evaluate((v:HTMLVideoElement)=>!v.paused)).toBe(true);
      await expect.poll(()=>videos.first().evaluate((v:HTMLVideoElement)=>v.paused)).toBe(true);
    });
  });
}

test('web Reels loads the next page as the viewer approaches the end', async ({page}) => {
  const initial = {kind:'reels',id:null,lang:'en',loginEnabled:false,analyticsContainerId:null,
    items:[reel,{...reel,id:'reel-2'}],nextCursor:'reel-2'};
  await page.route('**/web-reels-pagination', route => route.fulfill({contentType:'text/html',body:
    `<html><body><div id="showcase"></div><script id="showcase-data" type="application/json">${JSON.stringify(initial)}</script><script type="module">import Refresh from '/@react-refresh';Refresh.injectIntoGlobalHook(window);window.__vite_plugin_react_preamble_installed__=true;window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;import('/src/web-entry.tsx');</script></body></html>`}));
  await page.route('**/api/showcase/data?*', route => {
    expect(new URL(route.request().url()).searchParams.get('cursor')).toBe('reel-2');
    return route.fulfill({json:{...initial,items:[{...reel,id:'reel-3'}],nextCursor:null}});
  });
  await page.route('**/fixture-reel.webm', route => route.fulfill({contentType:'video/webm',path:'tests/browser-smoke/fixtures/profile-preview.webm'}));
  await page.goto('/web-reels-pagination');
  await page.locator('.showcase-reels').evaluate((el:HTMLElement)=>el.scrollTo(0,el.clientHeight));
  await expect(page.locator('.showcase-reels .reel-card')).toHaveCount(3);
});

test('web Reels shows an empty state inside the viewer', async ({page}) => {
  const data = {kind:'reels',id:null,lang:'en',loginEnabled:false,analyticsContainerId:null,items:[],nextCursor:null};
  await page.route('**/web-reels-empty', route => route.fulfill({contentType:'text/html',body:
    `<html><body><div id="showcase"></div><script id="showcase-data" type="application/json">${JSON.stringify(data)}</script><script type="module">import Refresh from '/@react-refresh';Refresh.injectIntoGlobalHook(window);window.__vite_plugin_react_preamble_installed__=true;window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;import('/src/web-entry.tsx');</script></body></html>`}));
  await page.goto('/web-reels-empty');
  await expect(page.locator('.showcase-reels').getByRole('status')).toHaveText('Nothing published yet');
  await expect(page.locator('.showcase-reels').getByRole('status')).toBeInViewport();
});
