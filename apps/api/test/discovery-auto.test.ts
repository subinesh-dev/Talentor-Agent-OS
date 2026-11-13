import {test} from 'node:test';
import assert from 'node:assert/strict';
import {openDb,migrate} from '../src/db.js';
import {tickDiscoveryAuto} from '../src/discovery-auto.js';
test('auto search enqueues once per interval and stays off when disabled',async()=>{const db=await openDb(true);await migrate(db);try{await db.query("INSERT INTO discovery_auto(actor,enabled) VALUES('auto-test',true)");await tickDiscoveryAuto(db);await tickDiscoveryAuto(db);assert.equal((await db.query('SELECT * FROM discovery_chat_runs')).rows.length,1);await db.query("UPDATE discovery_auto SET enabled=false,next_run_at=now()-interval '1 hour'");await tickDiscoveryAuto(db);assert.equal((await db.query('SELECT * FROM discovery_chat_runs')).rows.length,1);}finally{await db.close();}});
