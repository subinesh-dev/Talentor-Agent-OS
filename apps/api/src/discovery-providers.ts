export const activeDiscoveryProviders = ["mindcase"] as const;

export function isActiveDiscoveryProvider(provider: string): boolean {
  return (activeDiscoveryProviders as readonly string[]).includes(provider);
}

export function assertDiscoveryProvider(provider: string): void {
  if (!isActiveDiscoveryProvider(provider)) {
    throw Object.assign(new Error("This discovery provider has been removed. Use Mindcase."), { status: 410 });
  }
}
