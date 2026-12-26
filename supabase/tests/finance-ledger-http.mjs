import { testLedger } from './finance-ledger-cases.mjs';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// Disposable PostgreSQL + real PostgREST only; no Supabase remote credentials are read.
// Run from the repository root: node supabase/tests/finance-ledger-http.mjs <postgrest binary>
// PG_BIN overrides the native PostgreSQL 17 installation; no global PATH change.
const pgBin = process.env.PG_BIN ?? (process.platform === 'win32' ? join(process.env.ProgramFiles, 'PostgreSQL', '17', 'bin') : '');
const executable = (name) => join(pgBin, process.platform === 'win32' ? name + '.exe' : name);
if (!process.argv[2]) throw new Error('Provide the path to a PostgREST binary');
const pgDir = mkdtempSync(join(tmpdir(), 'finance-http-'));
process.env.PGCONNECT_TIMEOUT = '2';
const db = ['-w', '-X', '-h', '127.0.0.1', '-p', '56443', '-U', 'finance_admin', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'];
const baseUrl = 'http://127.0.0.1:56444';
const jwtSecret = randomUUID() + randomUUID();
const orgA = '10000000-0000-0000-0000-000000000001';
const orgB = '10000000-0000-0000-0000-000000000002';
const user = (n) => '00000000-0000-0000-0000-00000000000' + n;
const jwt = (claims) => {
  const enc = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const body = enc({ alg: 'HS256', typ: 'JWT' }) + '.' + enc({
    role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 600, ...claims,
  });
  return body + '.' + createHmac('sha256', jwtSecret).update(body).digest('base64url');
};
const call = async (path, body, token, method = 'POST') => {
  const response = await fetch(baseUrl + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  const raw = await response.text();
  return { status: response.status, data: raw ? JSON.parse(raw) : null };
};
const tokenA = jwt({ sub: user(1) });
const tokenB = jwt({ sub: user(2) });
const tokenDemo = jwt({ sub: user(3) });
const expect = (response, code, errorCode) => {
  assert.equal(response.status, code, JSON.stringify(response));
  if (errorCode) {
    assert.equal(response.data.code, errorCode);
    assert.deepEqual(Object.keys(response.data).sort(), ['code', 'details', 'hint', 'message']);
  }
  return response.data;
};
let pg;
let api;
let apiLog = '';
try {
  execFileSync(executable('initdb'), ['-D', pgDir, '-U', 'finance_admin', '-A', 'trust', '--no-locale', '-E', 'UTF8'], { stdio: ['ignore', 'ignore', 'inherit'] });
  pg = spawn(executable('postgres'), ['-D', pgDir, '-p', '56443', '-h', '127.0.0.1'], { windowsHide: true, stdio: 'ignore' });
  let ready = false;
  for (let i = 0; i < 80; i++) {
    try { execFileSync(executable('psql'), [...db, '-c', 'select 1'], { stdio: 'ignore' }); ready = true; break; }
    catch { await sleep(100); }
  }
  assert(ready, 'PostgreSQL unavailable');
  const serverVersionNum = Number(execFileSync(executable('psql'), [...db, '-Atc', 'show server_version_num'], { encoding: 'utf8' }).trim());
  assert.equal(Math.floor(serverVersionNum / 10000), 17, `Finance tests require PostgreSQL 17; server_version_num=${serverVersionNum}`);
  console.log('PostgreSQL ' + execFileSync(executable('psql'), [...db, '-Atc', 'show server_version'], { encoding: 'utf8' }).trim());
  const fixture = execFileSync(executable('psql'), [...db, '-f', 'supabase/tests/finance-ledger.sql'], { encoding: 'utf8' });
  assert.match(fixture, /Finance ledger SQL regression passed/);
  console.log('PASS managed-role migration, RLS, unchanged data/contracts/memberships and private helper ACLs'); const counters = (marker) => Object.fromEntries(fixture.replaceAll('\r','').split(marker)[1]
    .match(/^(?:tables|colonnes|policies|fonctions|index|crons) [0-9]+$/gm).slice(0,6).map(line => {
      const [name,value] = line.split(' '); return [name,Number(value)];
    }));
  const before = counters('Managed fixture counters before repair');
  const after = counters('Managed fixture counters after repair');
  assert.equal(Object.keys(before).length,6); assert.equal(Object.keys(after).length,6);
  for (const [name,value] of Object.entries(before)) assert.equal(after[name],value+(name==='fonctions'?1:0),name);
  const ledgerBefore=counters('Ledger counters before migration');
  const ledgerAfter=counters('Ledger counters after migration');
  const delta={tables:1,colonnes:13,policies:2,fonctions:8,index:7,crons:0};
  for(const [name,value] of Object.entries(delta)) assert.equal(ledgerAfter[name]-ledgerBefore[name],value,name);
  console.log('PASS measured ledger schema delta',JSON.stringify(delta));
  execFileSync(executable('psql'), db, {input: 'CREATE ROLE authenticator LOGIN NOINHERIT; GRANT anon, authenticated TO authenticator;',stdio:['pipe','ignore','inherit']});
  const binary = process.argv[2];
  console.log(execFileSync(binary, ['--version'], { encoding: 'utf8' }).trim());
  api = spawn(binary, [], { windowsHide: true, env: { ...process.env,
    PGRST_DB_URI: 'postgresql://authenticator@127.0.0.1:56443/postgres',
    PGRST_DB_SCHEMAS: 'public', PGRST_DB_ANON_ROLE: 'anon', PGRST_JWT_SECRET: jwtSecret,
    PGRST_SERVER_HOST: '127.0.0.1', PGRST_SERVER_PORT: '56444',
  } });
  api.on('error', (err) => { apiLog += err.message; });
  for (const stream of [api.stdout, api.stderr]) stream.on('data', (data) => { apiLog = (apiLog + String(data)).slice(-7000); });
  ready = false;
  for (let i = 0; i < 80; i++) {
    try { if ((await fetch(baseUrl, { signal: AbortSignal.timeout(300) })).ok) { ready = true; break; } }
    catch {}
    await sleep(100);
  }
  assert(ready, 'PostgREST unready');
  const sql = (query) => execFileSync(executable('psql'), [...db,'-Atc',query], {encoding:'utf8'});
  const archiveAfterLock = (id) => {
    const child=spawn(executable('psql'),db,{windowsHide:true,stdio:['pipe','pipe','pipe']});
    let output='';let errors='';let resolveLocked;let rejectLocked;
    const locked=new Promise((resolve,reject)=>{resolveLocked=resolve;rejectLocked=reject;});
    child.stdout.on('data',chunk=>{output+=String(chunk);if(output.includes('ACCOUNT_LOCKED'))resolveLocked();});
    child.stderr.on('data',chunk=>{errors+=String(chunk);});
    const done=new Promise((resolve,reject)=>{child.on('error',reject);child.on('exit',code=>{if(code===0)resolve();else{rejectLocked(new Error(errors));reject(new Error(errors));}});});
    child.stdin.end("BEGIN;\nSELECT id FROM public.finance_accounts WHERE id='"+id+"' FOR UPDATE;\n\\echo ACCOUNT_LOCKED\nSELECT pg_sleep(0.5);\nUPDATE public.finance_accounts SET archived_at=clock_timestamp() WHERE id='"+id+"';\nCOMMIT;\n");
    return {locked,done};
  };
  await testLedger({call,expect,tokenA,tokenB,tokenDemo,orgA,orgB,user,sql,archiveAfterLock});

} catch (error) {
  console.error(error.message);
  console.error(apiLog);
  process.exitCode = 1;
} finally {
  api?.kill();
  if (pg) {
    try { execFileSync(executable('pg_ctl'), ['-D', pgDir, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' }); }
    catch { pg.kill(); }
  }
}
