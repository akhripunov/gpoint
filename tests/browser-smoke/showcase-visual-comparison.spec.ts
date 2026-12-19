import { test, expect } from '@playwright/test';
import { installMiniAppBrowserMocks } from './miniapp-mocks';
import { resolve } from 'node:path';

test('capture Mini App feed and reels for design comparison', async ({ page }, testInfo) => {
  const { errors } = await installMiniAppBrowserMocks(page);
  const out=testInfo.outputDir;
  await page.setViewportSize({width:390,height:900});
  await page.route('http://127.0.0.1:5399/reels**', async route=>{
    await route.fulfill({json:{items:[{id:'visual-reel',caption:'Local visual preview',creator:{
      id:'browser-smoke-model-id',slug:'models_hub',displayName:'Models Hub',avatarUrl:'/media/assets/fixture-avatar'
    },media:[{id:'visual-video',kind:'VIDEO',readUrl:'/visual-fixture.webm'}],likesCount:0,commentsCount:0}],nextCursor:null}});
  });
  await page.route('**/visual-fixture.webm',route=>route.fulfill({path:resolve('tests/browser-smoke/fixtures/profile-preview.webm'),contentType:'video/webm'}));
  await page.goto('/');
  await expect(page.locator('.post-card').first()).toBeVisible();
  await page.locator('.post-media img').first().evaluate((img:HTMLImageElement)=>img.decode());
  await page.screenshot({path:out+'/miniapp-feed-390.png',fullPage:true});
  await page.getByRole('button',{name:'Reels',exact:true}).click();
  await expect(page.locator('.reel-card').first()).toBeVisible();
  await page.screenshot({path:out+'/miniapp-reels-390.png'});
  expect(errors).toEqual([]);
});
