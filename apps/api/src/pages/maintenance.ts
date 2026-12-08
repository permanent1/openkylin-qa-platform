import type { Pool } from 'pg';
import { transaction, HttpError, one } from '../catalog/database.js';
import { queuePageJob } from './service.js';
export function startPageMaintenance(pool:Pool,origins:readonly string[],onError:()=>void){
 let active:Promise<void>|undefined;
 const timer=setInterval(()=>{if(active)return;active=transaction(pool,async db=>{
  const {rows:[due]}=await db.query(`SELECT environment_id,actor_id FROM page_probe_schedules WHERE enabled AND next_run_at<=now() ORDER BY next_run_at LIMIT 1 FOR UPDATE SKIP LOCKED`);
  if(!due)return;
  await db.query("UPDATE page_probe_schedules SET next_run_at=now()+interval_minutes*interval '1 minute' WHERE environment_id=$1",[due.environment_id]);
  await db.query('SAVEPOINT dispatch_pages');
  try{
   const actor=await one<{permissions:string[]}>(db,`SELECT array_agg(DISTINCT rp.permission) AS permissions FROM users u JOIN user_roles ur ON ur.user_id=u.id
    JOIN role_permissions rp ON rp.role_id=ur.role_id WHERE u.id=$1 AND u.enabled GROUP BY u.id`,[due.actor_id]);
   if(!actor.permissions.includes('run:trigger')||!actor.permissions.includes('schedule:write'))throw new HttpError(403,'PAGE_ACTOR_FORBIDDEN','策略维护者权限不足');
   await queuePageJob(db,due.actor_id,'planned:'+due.environment_id+':'+new Date().toISOString(),due.environment_id,origins,'PROBE',undefined,'SCHEDULE');
   await db.query('UPDATE page_probe_schedules SET last_error=NULL WHERE environment_id=$1',[due.environment_id]);
  }catch(e){await db.query('ROLLBACK TO SAVEPOINT dispatch_pages');if(!(e instanceof HttpError))throw e;
   await db.query(`UPDATE page_probe_schedules SET last_error=$2,enabled=CASE WHEN $3 THEN enabled ELSE false END,
    next_run_at=CASE WHEN $3 THEN now()+interval '1 minute' ELSE NULL END WHERE environment_id=$1`,[due.environment_id,e.code,e.code==='PAGE_PROBE_BUSY']);
  }await db.query('RELEASE SAVEPOINT dispatch_pages');
 }).catch(onError).finally(()=>{active=undefined;});},2000);
 return async()=>{clearInterval(timer);await active;};
}
