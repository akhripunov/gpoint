import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { bootstrap } from '../src/main.js';
import { createSession } from '../src/session.js';

const db=new PrismaClient();
let app:Awaited<ReturnType<typeof bootstrap>>, postId='', reelId='', hiddenId='', web='', mini='', creatorId='';
const base='http://127.0.0.1:3057';
const bot='local-test-bot-token';
const stamp=BigInt(Date.now());
function signed(id:number) {
  const fields={id,first_name:'Fixture',auth_date:Math.floor(Date.now()/1000)};
  const check=Object.entries(fields).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+'='+v).join('\n');
  const hash=createHmac('sha256',createHash('sha256').update(bot).digest()).update(check).digest('hex');
  return {...fields,hash};
}
async function call(path:string,token?:string,method='GET',body?:unknown) {
  const r=await fetch(base+path,{method,headers:{...(token?{authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'content-type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
  return {status:r.status,body:await r.json().catch(()=>null)};
}
before(async()=>{
  process.env.API_PORT='3057';process.env.TELEGRAM_BOT_TOKEN=bot;process.env.GPOINT_WEB_TELEGRAM_LOGIN_ENABLED='true';
  app=await bootstrap();
  const user=await db.user.create({data:{telegramUserId:stamp,firstName:'Fixture'}});
  mini=createSession(user.id);
  const c=await db.creator.create({data:{slug:'showcase-fixture-'+stamp,displayName:'Fixture',profile:{create:{status:'APPROVED'}}}});
  creatorId=c.id;
  const posts=await Promise.all([false,true,false].map((isReel,i)=>db.post.create({data:{creatorId:c.id,type:isReel?'VIDEO':'TEXT',isReel,status:i===2?'HIDDEN':'PUBLISHED',safetyClassification:'SAFE',caption:'Fixture',publishedAt:new Date()}})));
  [postId,reelId,hiddenId]=posts.map(p=>p.id);
  const login=await call('/auth/telegram-web',undefined,'POST',signed(Number(stamp)));
  assert.equal(login.status,201);web=login.body.accessToken;
  await call('/app-age/self-attest',web,'POST',{confirmed18Plus:true});
});
after(async()=>{await app?.close();await db.$disconnect();});
test('public browsing, SSR, visibility and sitemap',async()=>{
  const feed=await call('/showcase/data?kind=feed');
  assert.equal(feed.status,200);assert.ok(feed.body.items.some((p:any)=>p.id===postId));
  assert.equal((await call('/showcase/data?kind=post&id='+hiddenId)).status,404);
  const page=await fetch(base+'/showcase/page?path=/post/'+postId+'&lang=ru');
  const html=await page.text();assert.match(html,/<html lang="en">/);assert.match(html,/rel="canonical" href="https:\/\/gpoint.one\/post\//);assert.doesNotMatch(html,/hreflang|showcase-languages/);assert.match(html,/rel="icon"[^>]+gpoint-favicon\.png/);assert.equal(page.status,200);assert.match(html,/application\/ld\+json/);assert.match(html,/post-card-v2/);
  const xml=await (await fetch(base+'/showcase/sitemap.xml')).text();assert.ok(xml.includes(postId));assert.ok(!xml.includes('lang=ru'));assert.ok(!xml.includes('lang=en'));assert.ok(!xml.includes(hiddenId));
  assert.equal((await call('/showcase/data?kind=reel&id='+reelId)).status,200);
  await db.post.update({where:{id:postId},data:{status:'HIDDEN'}});
  assert.equal((await call('/showcase/data?kind=post&id='+postId)).status,404);
  await db.post.update({where:{id:postId},data:{status:'PUBLISHED'}});
});
test('web always uses English and falls back to the original caption without a saved translation',async()=>{
  const source='Original caption';
  await db.post.update({where:{id:postId},data:{sourceText:source,sanitizedText:source,sourceLanguage:'ru'}});
  const read=async()=>{const r=await fetch(base+'/showcase/data?kind=post&id='+postId+'&lang=ru',{headers:{'accept-language':'ru-RU'}});return r.json();};
  const fallback=await read();assert.equal(fallback.lang,'en');assert.equal(fallback.items[0].caption,source);
  await db.postTranslation.create({data:{postId,language:'en',text:'English caption',provider:'saved',sourceHash:createHash('sha256').update(source).digest('hex')}});
  assert.equal((await read()).items[0].caption,'English caption');
});
test('web follow uses the shared creator relationship',async()=>{
  const read=async(token?:string)=>(await call('/showcase/data?kind=post&id='+postId,token)).body.items[0].creator.following;
  assert.equal(await read(),false);
  assert.equal((await call('/creators/'+creatorId+'/follow',undefined,'POST')).status,401);
  assert.equal((await call('/creators/'+creatorId+'/follow',web,'POST')).status,201);
  assert.equal(await read(web),true);
  assert.equal((await call('/creators/'+creatorId+'/follow',mini,'DELETE')).status,200);
  assert.equal(await read(web),false);
});
test('shared likes and comments across sessions and reels',async()=>{
  assert.equal((await call('/auth/telegram-web',undefined,'POST',{...signed(Number(stamp)),hash:'0'.repeat(64)})).status,401);
  for(const id of [postId,reelId]) {
    assert.equal((await call('/feed/'+id+'/like',web,'POST')).status,201);
    await call('/feed/'+id+'/like',web,'POST');
    assert.equal(await db.postLike.count({where:{postId:id}}),1);
    const miniPost=await call('/feed/'+id,mini);assert.equal(miniPost.body.likedByMe,true);
    await call('/feed/'+id+'/like',mini,'DELETE');
    const fresh=await call('/showcase/data?kind='+(id===reelId?'reel':'post')+'&id='+id,web);
    assert.equal(fresh.body.items[0].likedByMe,false);
  }
  const old=await db.postComment.create({data:{postId,userId:(await db.user.findUniqueOrThrow({where:{telegramUserId:stamp}})).id,text:'Legacy visible'}});
  const wc=await call('/feed/'+postId+'/comments',web,'POST',{text:'Public web'});
  assert.equal(wc.status,201);
  const mc=await call('/feed/'+postId+'/comments',mini);
  assert.ok(mc.body.items.some((c:any)=>c.id===wc.body.id));
  const publicMiniComment=await call('/feed/'+postId+'/comments',mini,'POST',{text:'Public Mini App'});
  assert.equal(publicMiniComment.status,201);
  const privateComment=await call('/feed/'+postId+'/comments',mini,'POST',{text:'Older visible comment'});
  const publicComments=await call('/showcase/comments/'+postId);
  assert.ok(publicComments.body.items.some((c:any)=>c.id===wc.body.id));
  assert.ok(publicComments.body.items.some((c:any)=>c.id===privateComment.body.id));
  assert.ok(publicComments.body.items.some((c:any)=>c.id===publicMiniComment.body.id));
  assert.ok(publicComments.body.items.some((c:any)=>c.id===old.id));
  assert.equal((await call('/showcase/data?kind=post&id='+postId)).body.items[0].commentsCount,publicComments.body.items.length);
  await db.postComment.update({where:{id:old.id},data:{status:'HIDDEN'}});
  assert.ok(!(await call('/showcase/comments/'+postId)).body.items.some((c:any)=>c.id===old.id));
  assert.ok(!(await call('/feed/'+postId+'/comments',mini)).body.items.some((c:any)=>c.id===old.id));
  const webComments=await call('/showcase/comments/'+postId,web);
  assert.ok(webComments.body.items.some((c:any)=>c.id===wc.body.id));
  assert.equal((await call('/feed/'+postId+'/comments/'+wc.body.id+'/report',web,'POST',{reason:'SPAM'})).status,201);
  await call('/feed/'+postId+'/comments/'+wc.body.id,mini,'DELETE');
  assert.ok(!(await call('/showcase/comments/'+postId)).body.items.some((c:any)=>c.id===wc.body.id));
  assert.equal((await call('/me',web)).status,403);
});

// Legacy synthetic data can have the default isTestPersona value.
test('synthetic profiles and their posts are absent from public routes and sitemap',async()=>{
  const c=await db.creator.create({data:{slug:'me36-synthetic-acb376ba',displayName:'Synthetic fixture',profile:{create:{status:'APPROVED'}}}});
  try {
    const p=await db.post.create({data:{creatorId:c.id,type:'TEXT',status:'PUBLISHED',caption:'Fixture',publishedAt:new Date()}});
    const xml=await (await fetch(base+'/showcase/sitemap.xml')).text();
    assert.ok(!xml.includes(c.slug));assert.ok(!xml.includes(p.id));
    assert.equal((await call('/showcase/data?kind=model&id='+c.slug)).status,404);
    assert.equal((await call('/showcase/data?kind=post&id='+p.id)).status,404);
  } finally { await db.post.deleteMany({where:{creatorId:c.id}});await db.creatorProfile.deleteMany({where:{creatorId:c.id}});await db.creator.delete({where:{id:c.id}}); }
});
