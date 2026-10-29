import { DiscoveryMonitor } from "./DiscoveryMonitor";
export function PublicJobSources({api,saved}:{api:(path:string,method?:string,body?:unknown)=>Promise<any>;saved:()=>Promise<void>}) { return <DiscoveryMonitor api={api} saved={saved} view="monitor" />; }
