import { test, expect } from '@playwright/test';

const creator = { id:'creator', slug:'example', displayName:'Example', bio:null, avatarUrl:null };
const reel = { id:'reel', isReel:true, caption:null, publishedAt:null, likesCount:0, commentsCount:0,
  likedByMe:false, creator, media:[{id:'video',kind:'VIDEO',width:720,height:1280,readUrl:'/fixture-reel.webm'}] };
const photo = { ...reel, id:'photo', isReel:false, media:[{id:'photo',kind:'IMAGE',width:960,height:1280,readUrl:'/fixture-photo.jpg'}] };

for (const viewport of [{width:320,height:700},{width:390,height:844},{width:1440,height:900}]) {
  test.describe(`web Reel layout ${viewport.width}`, () => {
    test.use({viewport});
    test('feed and Reels preserve portrait video while photos keep their layout', async ({page}) => {
      await page.route('**/web-layout-test*', route => {
        const kind = new URL(route.request().url()).searchParams.get('kind') === 'reels' ? 'reels' : 'feed';
        const data = {kind,id:null,lang:'en',loginEnabled:false,analyticsContainerId:null,items:kind==='feed'?[reel,photo]:[reel],nextCursor:null};
        return route.fulfill({contentType:'text/html',body:`<html><body><div id="showcase"></div><script id="showcase-data" type="application/json">${JSON.stringify(data)}</script><script type="module">import Refresh from '/@react-refresh';Refresh.injectIntoGlobalHook(window);window.__vite_plugin_react_preamble_installed__=true;window.$RefreshReg$=()=>{};window.$RefreshSig$=()=>type=>type;import('/src/web-entry.tsx');</script></body></html>`});
      });
      await page.route('**/fixture-reel.webm', route => route.fulfill({contentType:'video/webm',path:'tests/browser-smoke/fixtures/profile-preview.webm'}));
      await page.route('**/fixture-photo.jpg', route => route.fulfill({contentType:'image/jpeg',path:'design/assets/creator-profile/post-01.jpg'}));
      await page.goto('/web-layout-test?kind=feed');
      const feedVideo = page.locator('.showcase-feed .post-card-reel video');
      await expect(feedVideo).toBeVisible();
      await expect(feedVideo).toHaveCSS('object-fit','contain');
      const feedBox = await feedVideo.boundingBox();
      expect(feedBox!.width / feedBox!.height).toBeCloseTo(9 / 16, 2);
      expect(feedBox!.width).toBeLessThanOrEqual(390);
      await expect(page.locator('.showcase-feed .post-card:not(:has(.post-card-reel)) img')).toBeVisible();
      await page.goto('/web-layout-test?kind=reels');
      const frame = page.locator('.showcase-reels .reel-card');
      await expect(frame).toBeVisible();
      const reelBox = await frame.boundingBox();
      expect(reelBox!.width / reelBox!.height).toBeCloseTo(9 / 16, 2);
      await expect(frame.locator('video')).toHaveCSS('object-fit','contain');
    });
  });
}
