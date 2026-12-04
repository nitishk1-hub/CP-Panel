import fs from 'node:fs/promises';import {constants} from 'node:fs';import path from 'node:path';
export const stateSchemaVersion=1;
// Migrations upgrade panel state from an older schema version to the next one.
// The key is the version being migrated FROM; the value upgrades state in place.
// Every migration must be idempotent and must not lose data on re-run.
const migrations={
  // Example for a future version 2:
  // 1: async dataDir => { /* transform files written by schema 1 */ }
};
async function readSchemaFile(file){
 const handle=await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW);
 try{const st=await handle.stat();if(!st.isFile()||st.nlink!==1||st.uid!==process.getuid?.()||(st.mode&0o077)||st.size>8192)throw Error('Panel state schema storage is unsafe');return JSON.parse(await handle.readFile('utf8'));}finally{await handle.close();}
}
export async function ensureStateSchema(dataDir){
 const file=path.join(dataDir,'state-schema.json');
 let existing=null;
 try{existing=await readSchemaFile(file);}catch(error){if(error.code!=='ENOENT')throw error;}
 if(existing&&typeof existing.schema==='number'&&existing.schema>stateSchemaVersion)throw Error('Unsupported panel state schema. Use a compatible release and reviewed state migration; no automatic downgrade was attempted.');
 if(existing&&existing.schema<stateSchemaVersion){
  // Back up the schema marker before mutating anything, then apply migrations in order.
  const backup=file+'.backup-'+Date.now();
  await fs.copyFile(file,backup);
  for(let v=existing.schema;v<stateSchemaVersion;v++){const migrate=migrations[v];if(migrate)await migrate(dataDir);}
  await fs.writeFile(file,JSON.stringify({schema:stateSchemaVersion,createdAt:existing.createdAt,migratedAt:new Date().toISOString(),from:existing.schema})+'\n',{flag:'w',mode:0o600});
  return {schema:stateSchemaVersion,migrated:true,from:existing.schema,backup};
 }
 try{await fs.writeFile(file,JSON.stringify({schema:stateSchemaVersion,createdAt:new Date().toISOString()})+'\n',{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST')throw error;}
 const record=await readSchemaFile(file);if(record.schema!==stateSchemaVersion)throw Error('Unsupported panel state schema. Use a compatible release and reviewed state migration; no automatic downgrade was attempted.');
 return record;
}
