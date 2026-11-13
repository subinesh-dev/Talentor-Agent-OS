import {isIP} from "node:net";
import {ipKeyGenerator} from "express-rate-limit";
import type {Request} from "express";
// Only trust Vercel's overwritten platform header while executing on Vercel.
// Local/direct backends do not trust caller-supplied forwarding headers.
export function requestRateKey(req:Request){
 const header=process.env.VERCEL==='1'?req.headers['x-vercel-forwarded-for']:undefined;
 const address=typeof header==='string'?header.split(',')[0].trim():'';
 return ipKeyGenerator(isIP(address)?address:(req.ip||req.socket.remoteAddress||'unknown'));
}
