export const activeDiscoveryProviders = ["mindcase"] as const;
export function assertDiscoveryProvider(provider:string):void {
 if(!(activeDiscoveryProviders as readonly string[]).includes(provider))throw Object.assign(new Error("This discovery provider has been removed. Use Mindcase."),{status:410});
}
