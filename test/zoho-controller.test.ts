import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthenticationAndCurrentUserController } from '../src/modules/authentication-and-current-user/authentication-and-current-user.module';

function response() {
  const headers:Record<string,string>={}, cookies:any[]=[], cleared:any[]=[], redirects:any[]=[];
  return {headers,cookies,cleared,redirects,setHeader:(key:string,value:string)=>{headers[key]=value;},cookie:(...args:any[])=>cookies.push(args),clearCookie:(...args:any[])=>cleared.push(args),redirect:(...args:any[])=>redirects.push(args)};
}

test('OAuth start redirects with a protected transient cookie and no-cache headers',async()=>{
  const auth:any={startZohoAuth:async()=>({url:'https://accounts.zoho.in/oauth/v2/auth?state=public-state',cookieValue:'signed-cookie'})};
  const controller=new AuthenticationAndCurrentUserController({} as any,auth), res=response();
  await controller.zohoStart('web','/today',res);
  assert.equal(res.cookies[0][0],'grid_oauth'); assert.equal(res.cookies[0][2].httpOnly,true);
  assert.equal(res.cookies[0][2].path,'/api/v1/auth/zoho'); assert.equal(res.cookies[0][2].sameSite,'lax');
  assert.equal(res.headers['Cache-Control'],'no-store'); assert.equal(res.headers['Referrer-Policy'],'no-referrer');
  assert.match(res.redirects[0][1],/^https:\/\/accounts\.zoho\.in/);
});

test('Web OAuth callback keeps the session token in HttpOnly cookie, not redirect URL',async()=>{
  const auth:any={completeZohoCallback:async()=>({ok:true,platform:'WEB',token:'private-session-token',ttlMs:60000,returnTo:'/today',cfg:{webUrl:'https://gridv2.clearenergy.ai'}}),webSessionCookieOptions:()=>({httpOnly:true,secure:true,sameSite:'none',path:'/'})};
  const controller=new AuthenticationAndCurrentUserController({} as any,auth), res=response();
  await controller.zohoCallback({code:'provider-code',state:'public-state'},{cookies:{grid_oauth:'signed-cookie'},headers:{}},res);
  assert.equal(res.cookies[0][1],'private-session-token'); assert.equal(res.cookies[0][2].httpOnly,true);
  assert.deepEqual(res.redirects[0],[302,'https://gridv2.clearenergy.ai/today']);
  assert.equal(JSON.stringify(res.redirects).includes('private-session-token'),false);
  assert.equal(res.cleared[0][0],'grid_oauth'); assert.equal(res.cleared[0][1].path,'/api/v1/auth/zoho');
});

test('Refused and cancelled callbacks redirect only sanitized reason codes and no user email',async()=>{
  for(const reason of ['cancelled','expired','failed','not_added','turned_off','unverified']) {
    const auth:any={completeZohoCallback:async()=>({ok:false,reason,domain:'clearenergy.ai',email:'private@clearenergy.ai',platform:'WEB',cfg:{webUrl:'https://gridv2.clearenergy.ai'}})};
    const controller=new AuthenticationAndCurrentUserController({} as any,auth), res=response();
    await controller.zohoCallback({}, {cookies:{},headers:{}},res);
    const url=new URL(res.redirects[0][1]);
    assert.equal(url.pathname,'/login'); assert.equal(url.searchParams.get('error'),reason);
    assert.equal(url.searchParams.has('email'),false); assert.equal(res.cookies.length,0);
  }
});

test('Provider or database outage clears OAuth cookie and redirects with a generic error',async()=>{
  const auth:any={completeZohoCallback:async()=>{throw new Error('provider-token-or-internal-details');}};
  const controller=new AuthenticationAndCurrentUserController({} as any,auth), res=response();
  await controller.zohoCallback({}, {cookies:{},headers:{}},res);
  assert.equal(res.cleared[0][0],'grid_oauth');
  assert.equal(new URL(res.redirects[0][1]).searchParams.get('error'),'failed');
  assert.equal(JSON.stringify(res.redirects).includes('provider-token-or-internal-details'),false);
});

test('Discovery/start failure returns the user to login with a safe retry message',async()=>{
  const auth:any={startZohoAuth:async()=>{throw new Error('raw-provider-secret');}};
  const controller=new AuthenticationAndCurrentUserController({} as any,auth),res=response();
  await controller.zohoStart('web','/today',res);
  assert.equal(new URL(res.redirects[0][1]).searchParams.get('error'),'failed');
  assert.equal(JSON.stringify(res.redirects).includes('raw-provider-secret'),false);
  assert.equal(res.cleared[0][0],'grid_oauth');
});
