export const activeDiscoveryProviders = ["mindcase","greenhouse","lever","ashby"] as const;
export function assertDiscoveryProvider(provider:string):void {
 if(!(activeDiscoveryProviders as readonly string[]).includes(provider))throw Object.assign(new Error("This discovery provider has been removed. Use Mindcase, Greenhouse, Lever or Ashby."),{status:410});
}
