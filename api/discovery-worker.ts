import {queue,consumeDiscoveryQueue,DiscoveryPending} from "../apps/api/src/discovery-queue.js";
import {queueDatabase} from "../apps/api/src/queue-runtime.js";
import {discoveryChatTick} from "../apps/api/src/discovery-chat.js";
export default queue.handleNodeCallback<{runId:string}>(async(message,metadata)=>{
 const db=await queueDatabase();
 await consumeDiscoveryQueue(db,message,metadata.deliveryCount,id=>discoveryChatTick(db,undefined,undefined,id));
},{visibilityTimeoutSeconds:180,retry:(error,metadata)=>{
 if(error instanceof DiscoveryPending)return {afterSeconds:error.afterSeconds};
 // Database/network failures retry with bounded backoff; the SQL run expires after one hour.
 if(metadata.deliveryCount>80)return {acknowledge:true};
 return {afterSeconds:Math.min(180,5*2**Math.min(metadata.deliveryCount,5))};
}});
