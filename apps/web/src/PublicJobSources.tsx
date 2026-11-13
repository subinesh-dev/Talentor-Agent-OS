import { DiscoveryChat } from "./DiscoveryChat";
export function PublicJobSources({api,saved}:{api:(path:string,method?:string,body?:unknown)=>Promise<any>;saved:()=>Promise<void>}) { return <DiscoveryChat api={api} saved={saved} />; }
