import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

// Disposable PostgreSQL + real PostgREST only; no Supabase remote credentials are read.
// Run from the repository root: node supabase/tests/finance-private-actor-http.mjs <postgrest binary>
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
const input = (amount, org = orgA) => ({
  p_org_id: org, p_operation_key: randomUUID(), p_name: 'HTTP test',
  p_kind: 'bank', p_opened_on: '2026-12-01', p_opening_minor: amount,
});
const create = (args, token = tokenA) => call('/rpc/finance_create_account', args, token);
const list = (org, token = tokenA) => call('/rpc/finance_list_accounts', { p_org_id: org }, token);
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
  const fixture = execFileSync(executable('psql'), [...db, '-f', 'supabase/tests/finance-private-actor.sql'], { encoding: 'utf8' });
  assert.match(fixture, /Finance hosted private identity regression passed/);
  console.log('PASS managed-role migration, RLS, unchanged data/contracts/memberships and private helper ACLs'); const counters = (marker) => Object.fromEntries(fixture.replaceAll('\r','').split(marker)[1]
    .match(/^(?:tables|colonnes|policies|fonctions|index|crons) [0-9]+$/gm).slice(0,6).map(line => {
      const [name,value] = line.split(' '); return [name,Number(value)];
    }));
  const before = counters('Managed fixture counters before repair');
  const after = counters('Managed fixture counters after repair');
  assert.equal(Object.keys(before).length,6); assert.equal(Object.keys(after).length,6);
  for (const [name,value] of Object.entries(before)) assert.equal(after[name],value+(name==='fonctions'?1:0),name);
  console.log('PASS measured schema delta: +1 function, other five counters unchanged');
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
  const run = async (name, check) => {
    try { await check(); console.log('PASS ' + name); }
    catch (error) { console.error('FAIL ' + name + ': ' + error.message); process.exitCode = 1; }
  };
  await run('anonymous and invalid/missing identity', async () => {
    expect(await call('/rpc/finance_create_account', input('1')), 401, '42501');
    expect(await call('/rpc/finance_list_accounts', { p_org_id: orgA }), 401, '42501');
    expect(await list(orgA, 'invalid.jwt.token'), 401);
    expect(await list(orgA, jwt({})), 403, '42501');
  });
  await run('HTTP write/read, JSON shape and exact bigint strings', async () => {
    const amounts = ['9223372036854775807', '-9223372036854775808', '0', '101', '-101'];
    const balances = expect(await list(orgA), 200);
    assert(Array.isArray(balances));
    for (const amount of amounts) {
      const row = expect(await create(input(amount)), 200);
      assert.deepEqual(Object.keys(row).sort(), ['account_id', 'balance_minor', 'opening_transaction_id']);
      assert.equal(typeof row.balance_minor, 'string');
      assert.equal(row.balance_minor, amount);
      assert.equal(BigInt(row.balance_minor), BigInt(amount));
      const account = expect(await list(orgA), 200).find((item) => item.id === row.account_id);
      assert.deepEqual(Object.keys(account).sort(), ['archived_at', 'balance_minor', 'currency', 'id', 'kind', 'name', 'opened_on']);
      assert.equal(account.balance_minor, amount);
      assert.equal(account.currency, 'EUR');
    }
  });
  await run('same key sequential and parallel, changed request HTTP 409', async () => {
    const args = input('9007199254740993');
    const before = expect(await list(orgA), 200).length;
    const replies = await Promise.all(Array.from({ length: 8 }, () => create(args)));
    const results = replies.map((reply) => expect(reply, 200));
    for (const result of results) assert.deepEqual(result, results[0]);
    assert.deepEqual(expect(await create(args), 200), results[0]);
    expect(await create({ ...args, p_opening_minor: '10' }), 409, '23505');
    assert.equal(expect(await list(orgA), 200).length, before + 1);
  });
  await run('owner, organization and demo restrictions', async () => {
    assert.deepEqual(expect(await list(orgA, tokenB), 200), []);
    assert.equal(expect(await list(orgB, tokenB), 200).length, 1);
    expect(await list(orgB), 403, '42501');
    expect(await create(input('1', orgB)), 403, '42501');
    expect(await create(input('1'), tokenDemo), 403, '42501');
    assert.deepEqual(expect(await list(orgA, tokenDemo), 200), []);
  });
  await run('writes blocked on every Finance table', async () => {
    for (const table of ['finance_accounts', 'finance_transactions', 'finance_command_receipts']) {
      for (const method of ['POST', 'PATCH', 'DELETE']) {
        const reply = await call('/' + table, method === 'DELETE' ? undefined : {}, tokenA, method);
        assert([403, 404].includes(reply.status), JSON.stringify({ table, method, reply }));
      }
    }
  });
  await run('private helper not exposed and direct table reads forbidden', async () => {
    expect(await call('/rpc/current_user_id', {}, tokenA), 404, 'PGRST202');
    const hidden = await fetch(baseUrl + '/rpc/current_user_id', {method:'POST',headers:{'Content-Type':'application/json','Content-Profile':'finance_private',Authorization:'Bearer '+tokenA},body:'{}'});
    assert.equal(hidden.status,406); assert.equal((await hidden.json()).code,'PGRST106');
    for (const table of ['finance_accounts','finance_transactions','finance_command_receipts']) {
      const read = await call('/'+table,undefined,tokenA,'GET');
      assert([403,404].includes(read.status));
    }
  });
  await run('HTTP errors and rollback', async () => {
    const before = expect(await list(orgA), 200).length;
    expect(await create(input('1.01')), 400, '22023');
    expect(await create(input('9223372036854775808')), 400, '22003');
    const failArgs = input('876'); // The committed disposable fixture fails the last insert.
    const failure = await create(failArgs);
    assert(failure.status >= 400, JSON.stringify(failure));
    assert.equal(failure.data.code, 'P0876');
    assert.equal(expect(await list(orgA), 200).length, before);
    expect(await create({ ...failArgs, p_opening_minor: '875' }), 200);
  });
} catch (error) {
  console.error(error);
  console.error(apiLog);
  process.exitCode = 1;
} finally {
  api?.kill();
  if (pg) {
    try { execFileSync(executable('pg_ctl'), ['-D', pgDir, '-m', 'fast', '-w', 'stop'], { stdio: 'ignore' }); }
    catch { pg.kill(); }
  }
}
