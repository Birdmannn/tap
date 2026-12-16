import type {DatabaseSync} from 'node:sqlite'

export function capitalTables(db:DatabaseSync){
  db.exec(`CREATE TABLE IF NOT EXISTS operator_capital_jobs(id TEXT PRIMARY KEY,direction TEXT NOT NULL,amount TEXT NOT NULL,fee_limit TEXT NOT NULL,source_lock TEXT NOT NULL,target_lock TEXT NOT NULL,raw TEXT,hash TEXT UNIQUE,state TEXT NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,last_attempt INTEGER NOT NULL DEFAULT 0,error TEXT NOT NULL DEFAULT '');
    CREATE UNIQUE INDEX IF NOT EXISTS one_active_operator_capital_job ON operator_capital_jobs((1)) WHERE state NOT IN ('done','failed');
    CREATE TABLE IF NOT EXISTS operator_capital_goal(id INTEGER PRIMARY KEY CHECK(id=1),direction TEXT NOT NULL,target TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS operator_capital_status(id INTEGER PRIMARY KEY CHECK(id=1),snapshot TEXT NOT NULL,checked_at INTEGER NOT NULL);`)
}

export function capitalActive(db:DatabaseSync){
  if(!db.prepare("SELECT 1 FROM sqlite_master WHERE name='operator_capital_jobs'").get())return false
  return Boolean(db.prepare("SELECT 1 FROM operator_capital_jobs WHERE state NOT IN ('done','failed')").get())
}
