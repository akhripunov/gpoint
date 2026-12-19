import { expect, test } from "@playwright/test";
import { installMiniAppBrowserMocks } from "./miniapp-mocks";

test("feed card interactions and responsive layout", async ({ page }, testInfo) => {
  await installMiniAppBrowserMocks(page);
  let liked = false;
  let comments: Array<{id:string;name:string;text:string;createdAt:string;canDelete:boolean}> = [];
  await page.route("http://127.0.0.1:5399/feed/**", async route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === "/feed/for-you") return route.fulfill({json:{items:[{id:"p1",type:"IMAGE",caption:"A caption",likedByMe:liked,likesCount:liked?1:0,commentsCount:comments.length,following:false,creator:{id:"c1",slug:"model",displayName:"Model"},media:[{id:"fixture",kind:"IMAGE",readUrl:"/media/assets/fixture-post-01"}]}],nextCursor:null}});
    if (path.endsWith("/like")) { liked = req.method() === "POST"; return route.fulfill({json:{likedByMe:liked,likesCount:liked?1:0}}); }
    if (path.endsWith("/comments")) {
      if (req.method() === "POST") { const row={id:"cmt",name:"Member",text:JSON.parse(req.postData() || "{}").text,createdAt:new Date().toISOString(),canDelete:true}; comments.unshift(row); return route.fulfill({json:row}); }
      return route.fulfill({json:{items:comments,nextCursor:null}});
    }
    if (path.endsWith("/comments/cmt") && req.method() === "DELETE") {comments=[];return route.fulfill({json:{deleted:true}});}
    return route.fulfill({json:{}});
  });
  await page.goto("/");
  const card=page.locator(".post-card-v2").first();
  await expect(card).toBeVisible();
  await card.getByRole("button",{name:"Like",exact:true}).click();
  await expect(card.getByRole("button",{name:"Unlike"})).toHaveAttribute("aria-pressed","true");
  await card.getByRole("button",{name:"Comments"}).click();
  const dialog=page.getByRole("dialog");
  await expect(dialog.getByText("No comments yet")).toBeVisible();
  const close = await dialog.getByRole("button",{name:"Close"}).boundingBox();
  const send = await dialog.getByRole("button",{name:"Send"}).boundingBox();
  expect(close && send && close.y + close.height <= send.y).toBeTruthy();
  await page.screenshot({path:testInfo.outputPath("comments.png")});
  await dialog.getByRole("textbox",{name:"Add a comment"}).fill("Hello");
  await dialog.getByRole("button",{name:"Send"}).click();
  await expect(dialog.getByText("Hello")).toBeVisible();
  await dialog.getByRole("button",{name:"Delete comment"}).click();
  await expect(dialog.getByText("Hello")).toHaveCount(0);
  await dialog.getByRole("button",{name:"Close"}).click();
  await card.getByRole("button",{name:"Post actions"}).click();
  await expect(page.getByRole("menuitem",{name:"Not interested"})).toBeVisible();
  await expect(page.getByRole("menuitem")).toHaveCount(3);
  await page.screenshot({path:testInfo.outputPath("options.png")});
  await page.getByRole("menuitem",{name:"Report",exact:true}).click();
  await expect(page.getByRole("dialog",{name:"Report post"})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath("report.png")});
  await page.getByRole("dialog").getByRole("button",{name:"Safety concern"}).click();
  await expect(page.getByRole("dialog",{name:"Report post"})).toHaveCount(0);
  await card.getByRole("button",{name:"Share",exact:true}).click();
  await expect(page.getByRole("menuitem",{name:"Share",exact:true})).toBeVisible();
  await expect(page.getByRole("menuitem",{name:"Copy link",exact:true})).toBeVisible();
  await page.screenshot({path:testInfo.outputPath("share.png")});
  await page.getByRole("menuitem",{name:"Share",exact:true}).click();
  await expect.poll(() => page.evaluate(() => (window as any).__sharedUrl)).toContain("post_p1");
  await card.getByRole("button",{name:"Share",exact:true}).click();
  await page.getByRole("menuitem",{name:"Copy link",exact:true}).click();
  for (const width of [320,375,390,430,1280]) {
    await page.setViewportSize({width,height:844});
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await card.getByRole("button",{name:"Comments"}).click();
    const sheet = page.getByRole("dialog",{name:"Comments"});
    const inputBox = await sheet.getByRole("textbox",{name:"Add a comment"}).boundingBox();
    const closeBox = await sheet.getByRole("button",{name:"Close"}).boundingBox();
    expect(inputBox && closeBox && closeBox.y + closeBox.height <= inputBox.y).toBeTruthy();
    expect(inputBox && inputBox.x >= 0 && inputBox.x + inputBox.width <= width).toBeTruthy();
    await sheet.getByRole("button",{name:"Close"}).click();
  }
  await card.screenshot({path:"/private/tmp/gpoint-feed-card-v2-preview.png"});
});
