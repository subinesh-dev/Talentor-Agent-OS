import {test} from "node:test";
import assert from "node:assert/strict";
import {requestRateKey} from "../src/rate-key.js";
test('platform rate keys use the trusted Vercel header and ignore spoofed forwarding on local backends',()=>{
 const before=process.env.VERCEL;
 try{
 const req:any={headers:{'x-vercel-forwarded-for':'203.0.113.10','x-forwarded-for':'198.51.100.99',forwarded:'for=198.51.100.99'},ip:'127.0.0.1',socket:{remoteAddress:'127.0.0.1'}};
 process.env.VERCEL='1';assert.equal(requestRateKey(req),'203.0.113.10');req.headers['x-vercel-forwarded-for']='malformed';assert.equal(requestRateKey(req),'127.0.0.1');
 req.headers['x-vercel-forwarded-for']='2001:db8:1234:5600::1';const first=requestRateKey(req);req.headers['x-vercel-forwarded-for']='2001:db8:1234:5600::2';assert.equal(requestRateKey(req),first);
 delete process.env.VERCEL;req.headers['x-vercel-forwarded-for']='203.0.113.10';assert.equal(requestRateKey(req),'127.0.0.1');
 }finally{if(before===undefined)delete process.env.VERCEL;else process.env.VERCEL=before}
});
