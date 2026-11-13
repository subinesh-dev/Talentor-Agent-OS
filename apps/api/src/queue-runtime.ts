import {openDb,migrate,type Database} from "./db.js";
let pending:Promise<Database>|undefined;
export function queueDatabase(){
 if(process.env.DATABASE_MODE!=="postgres"||!process.env.DATABASE_URL)throw Error('Cloud discovery requires private PostgreSQL');
 return pending??=(async()=>{const db=await openDb();try{await migrate(db);return db}catch(e){await db.close();pending=undefined;throw e}})();
}
