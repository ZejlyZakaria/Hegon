// Imported by finance-ledger-http.mjs; all fixtures are local and disposable.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

export async function testLedger({call,expect,tokenA,tokenB,tokenDemo,orgA,orgB,user,sql,archiveAfterLock}) {
  let groups = 0;
  const run = async (name, fn) => { await fn(); groups++; console.log('PASS '+name); };
  const account = async (name, amount='0') => expect(await call('/rpc/finance_create_account',{
    p_org_id:orgA,p_operation_key:randomUUID(),p_name:name,p_kind:'bank',p_opened_on:'2026-12-01',p_opening_minor:amount,
  },tokenA),200).account_id;
  const a=await account('Ledger A','1000'); const b=await account('Ledger B');
  const args=(kind='income',amount='100',acc=a,dest=null)=>({p_org_id:orgA,p_operation_key:randomUUID(),p_kind:kind,
    p_account_id:acc,p_amount_minor:amount,p_effective_on:'2026-12-01',p_memo:'Test',p_destination_account_id:dest});
  const record=async input=>expect(await call('/rpc/finance_record_transaction',input,tokenA),200);
  const cancelArgs=id=>({p_org_id:orgA,p_operation_key:randomUUID(),p_operation_id:id});
  const cancel=async id=>expect(await call('/rpc/finance_cancel_operation',cancelArgs(id),tokenA),200);
  const correctArgs=(id,kind='income',amount='200')=>({...args(kind,amount),p_operation_id:id});
  const balances=async()=>expect(await call('/rpc/finance_list_accounts',{p_org_id:orgA},tokenA),200);
  const balance=async id=>BigInt((await balances()).find(x=>x.id===id).balance_minor);
  const total=async()=>(await balances()).reduce((n,x)=>n+BigInt(x.balance_minor),BigInt(0));
  const denied=(response,code)=>{assert(response.status>=400,JSON.stringify(response));assert.equal(response.data.code,code);};
  const counts=()=>sql("SELECT (SELECT count(*) FROM public.finance_operations)||','||(SELECT count(*) FROM public.finance_transactions)||','||(SELECT count(*) FROM public.finance_command_receipts)").trim();
  let income,expense;
  await run('income, expense and signed Wave1A openings',async()=>{
    income=(await record(args('income','230000'))).operation_id;
    expense=(await record(args('expense','72100'))).operation_id;
    assert.equal(await balance(a),BigInt('158900'));
    assert.equal((await balances()).find(x=>x.name==='Bank').balance_minor,'9007199254740993');
    assert.equal((await balances()).find(x=>x.name==='Overdraft').balance_minor,'-101');
  });
  await run('atomic transfer and preservation of global cash',async()=>{
    const before=await total(); const aBefore=await balance(a);
    const receipt=await record(args('transfer','10000',a,b));
    assert.equal(await total(),before); assert.equal(await balance(a),aBefore-BigInt(10000)); assert.equal(await balance(b),BigInt(10000));
    await cancel(receipt.operation_id); assert.equal(await total(),before); assert.equal(await balance(a),aBefore); assert.equal(await balance(b),BigInt(0));
    const overdraft=await record(args('transfer','1000000',a,b));assert((await balance(a))<BigInt(0));assert.equal(await total(),before);
    await cancel(overdraft.operation_id);assert.equal(await balance(a),aBefore);
  });
  await run('concurrent idempotent recording and changed payload conflicts',async()=>{
    const request=args('expense','10'); const before=await balance(a);
    const replies=await Promise.all(Array.from({length:8},()=>call('/rpc/finance_record_transaction',request,tokenA)));
    const first=expect(replies[0],200); replies.forEach(r=>assert.deepEqual(expect(r,200),first));
    assert.equal(await balance(a),before-BigInt(10));
    assert.deepEqual(await record(request),first);
    expect(await call('/rpc/finance_record_transaction',{...request,p_amount_minor:'11'},tokenA),409,'23505');
  });
  await run('idempotence key is shared with Wave1A account creation',async()=>{
    const key=randomUUID();
    expect(await call('/rpc/finance_create_account',{p_org_id:orgA,p_operation_key:key,p_name:'Key scope',p_kind:'cash',p_opened_on:'2026-12-01',p_opening_minor:'0'},tokenA),200);
    expect(await call('/rpc/finance_record_transaction',{...args(),p_operation_key:key},tokenA),409,'23505');
  });
  await run('cancellation, correction and immutable trace links',async()=>{
    const before=await balance(a); await cancel(expense); assert.equal(await balance(a),before+BigInt(72100));
    const correction=expect(await call('/rpc/finance_correct_operation',correctArgs(income,'income','240000'),tokenA),200);
    assert.equal(await balance(a),before+BigInt(72100)+BigInt(10000));
    denied(await call('/rpc/finance_cancel_operation',cancelArgs(income),tokenA),'55000');
    denied(await call('/rpc/finance_correct_operation',correctArgs(income),tokenA),'55000');
    assert.equal(sql(`SELECT count(*) FROM public.finance_operations WHERE corrects_operation_id='${income}'`).trim(),'1');
    await cancel(correction.operation_id);
    assert.equal(sql(`SELECT count(*) FROM public.finance_operations WHERE id='${income}'`).trim(),'1');
  });
  await run('concurrent identical cancellations apply once',async()=>{
    const op=(await record(args('expense','123'))).operation_id; const before=await balance(a); const request=cancelArgs(op);
    const replies=await Promise.all(Array.from({length:6},()=>call('/rpc/finance_cancel_operation',request,tokenA)));
    const first=expect(replies[0],200); replies.forEach(r=>assert.deepEqual(expect(r,200),first));
    assert.equal(await balance(a),before+BigInt(123));
  });
  await run('different cancellation keys and correction/cancellation races',async()=>{
    const op=(await record(args('expense','77'))).operation_id;
    const results=await Promise.all([call('/rpc/finance_cancel_operation',cancelArgs(op),tokenA),call('/rpc/finance_cancel_operation',cancelArgs(op),tokenA)]);
    assert.equal(results.filter(r=>r.status===200).length,1); results.filter(r=>r.status!==200).forEach(r=>denied(r,'55000'));
    const target=(await record(args('expense','88'))).operation_id;
    const race=await Promise.all([call('/rpc/finance_cancel_operation',cancelArgs(target),tokenA),call('/rpc/finance_correct_operation',correctArgs(target,'expense','99'),tokenA)]);
    assert.equal(race.filter(r=>r.status===200).length,1); race.filter(r=>r.status!==200).forEach(r=>denied(r,'55000'));
  });
  await run('concurrent corrections have one winner and exact replay',async()=>{
    const op=(await record(args('income','91'))).operation_id; const request=correctArgs(op,'income','92');
    const same=await Promise.all(Array.from({length:5},()=>call('/rpc/finance_correct_operation',request,tokenA)));
    const first=expect(same[0],200);same.forEach(r=>assert.deepEqual(expect(r,200),first));
    expect(await call('/rpc/finance_correct_operation',{...request,p_amount_minor:'93'},tokenA),409,'23505');
    const other=(await record(args('income','94'))).operation_id;
    const race=await Promise.all([call('/rpc/finance_correct_operation',correctArgs(other,'income','95'),tokenA),call('/rpc/finance_correct_operation',correctArgs(other,'income','96'),tokenA)]);
    assert.equal(race.filter(r=>r.status===200).length,1);race.filter(r=>r.status!==200).forEach(r=>denied(r,'55000'));
  });
  await run('failure at transfer second leg rolls back account effects and receipt',async()=>{
    sql(`CREATE FUNCTION public.finance_test_credit_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.account_id='${b}' AND NEW.kind='transfer' AND NEW.amount_minor=543 THEN RAISE EXCEPTION 'Injected credit failure' USING ERRCODE='P0543'; END IF; RETURN NEW; END; $$; CREATE TRIGGER finance_test_credit_failure BEFORE INSERT ON public.finance_transactions FOR EACH ROW EXECUTE FUNCTION public.finance_test_credit_failure();`);
    const before=counts();const cash=await total();const request=args('transfer','543',a,b);
    denied(await call('/rpc/finance_record_transaction',request,tokenA),'P0543');assert.equal(counts(),before);assert.equal(await total(),cash);
    sql('DROP TRIGGER finance_test_credit_failure ON public.finance_transactions; DROP FUNCTION public.finance_test_credit_failure();');
    await record(request);assert.equal(await total(),cash);
  });
  await run('correction failure after reversal is fully rolled back',async()=>{
    const original=(await record(args('income','30'))).operation_id;
    sql("CREATE FUNCTION public.finance_test_correction_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.kind='expense' AND NEW.amount_minor=-7777 THEN RAISE EXCEPTION 'Injected replacement failure' USING ERRCODE='P0777'; END IF; RETURN NEW; END; $$; CREATE TRIGGER finance_test_correction_failure BEFORE INSERT ON public.finance_transactions FOR EACH ROW EXECUTE FUNCTION public.finance_test_correction_failure();");
    const before=counts();const bal=await balance(a);
    denied(await call('/rpc/finance_correct_operation',correctArgs(original,'expense','7777'),tokenA),'P0777');assert.equal(counts(),before);assert.equal(await balance(a),bal);
    assert.equal(sql(`SELECT count(*) FROM public.finance_operations WHERE reverses_operation_id='${original}'`).trim(),'0');
    await cancel(original);
  });
  await run('transfer corrections reverse both legs before replacement',async()=>{
    const op=(await record(args('transfer','201',a,b))).operation_id;const before=await total();const oldA=await balance(a);
    const result=expect(await call('/rpc/finance_correct_operation',{...correctArgs(op,'transfer','301'),p_destination_account_id:b},tokenA),200);
    assert.equal(await total(),before);assert.equal(await balance(a),oldA-BigInt(100));
    assert.equal(sql(`SELECT count(*) FROM public.finance_transactions WHERE operation_id='${result.reversal_operation_id}'`).trim(),'2');
  });
  await run('negative balances and sums beyond int64 travel as exact text',async()=>{
    const c=await account('Exact sum');await record(args('income','9223372036854775807',c));
    const second=await record(args('income','9223372036854775807',c));assert.equal(await balance(c),BigInt('18446744073709551614'));
    await cancel(second.operation_id);assert.equal(await balance(c),BigInt('9223372036854775807'));
    const d=await account('Negative minimum','-9223372036854775808');await record(args('expense','1',d));
    assert.equal(await balance(d),BigInt('-9223372036854775809'));
  });
  await run('bad money, self transfers, future and pre-opening dates rejected',async()=>{
    for(const amount of ['0','-1','1.5','01']) denied(await call('/rpc/finance_record_transaction',args('income',amount),tokenA),'22023');
    denied(await call('/rpc/finance_record_transaction',args('income','9223372036854775808'),tokenA),'22003');
    denied(await call('/rpc/finance_record_transaction',args('transfer','1',a,a),tokenA),'22023');
    for(const date of ['9999-12-31','2026-01-01']) denied(await call('/rpc/finance_record_transaction',{...args(),p_effective_on:date},tokenA),'22023');
  });
  await run('user/org isolation, demo and unauthenticated denials',async()=>{
    const foreign=expect(await call('/rpc/finance_create_account',{p_org_id:orgA,p_operation_key:randomUUID(),p_name:'Other owner',p_kind:'cash',p_opened_on:'2026-12-01',p_opening_minor:'0'},tokenB),200).account_id;
    const before=counts();denied(await call('/rpc/finance_record_transaction',args('transfer','1',a,foreign),tokenA),'42501');assert.equal(counts(),before);
    denied(await call('/rpc/finance_record_transaction',args(),tokenB),'42501');
    denied(await call('/rpc/finance_record_transaction',{...args(),p_org_id:orgB},tokenA),'42501');
    denied(await call('/rpc/finance_record_transaction',args(),tokenDemo),'42501');
    expect(await call('/rpc/finance_record_transaction',args()),401,'42501');
    denied(await call('/rpc/finance_cancel_operation',cancelArgs(income),tokenB),'42501');
    denied(await call('/rpc/finance_list_transactions',{p_org_id:orgA,p_account_id:a},tokenB),'42501');
    assert.deepEqual(expect(await call('/rpc/finance_list_transactions',{p_org_id:orgA},tokenDemo),200),[]);
    for(const rpc of ['finance_cancel_operation','finance_correct_operation']) {
      const request=rpc==='finance_cancel_operation'?cancelArgs(income):correctArgs(income);
      denied(await call('/rpc/'+rpc,request,tokenDemo),'42501');expect(await call('/rpc/'+rpc,request),401,'42501');
    }
  });
  await run('deterministic keyset history, exact cents and immutable operation audit',async()=>{
    const rows=[];let cursor={};
    for(let i=0;i<200;i++){
      const page=expect(await call('/rpc/finance_list_transactions',{p_org_id:orgA,p_account_id:a,p_limit:2,...cursor},tokenA),200);
      rows.push(...page);if(page.length<2)break;const last=page.at(-1);cursor={p_before_created_at:last.created_at,p_before_id:last.id};
    }
    assert.equal(rows.length,Number(sql(`SELECT count(*) FROM public.finance_transactions WHERE account_id='${a}'`)));
    assert.equal(new Set(rows.map(r=>r.id)).size,rows.length);assert(rows.some(r=>r.kind==='opening'));assert(rows.some(r=>r.kind==='reversal'));
    assert.deepEqual(rows.map(r=>r.id),JSON.parse(sql(`SELECT json_agg(id ORDER BY created_at DESC,id DESC) FROM public.finance_transactions WHERE account_id='${a}'`)));
    rows.forEach(r=>assert.equal(typeof r.amount_minor,'string'));
    denied(await call('/rpc/finance_list_transactions',{p_org_id:orgA,p_limit:0},tokenA),'22023');
    denied(await call('/rpc/finance_list_transactions',{p_org_id:orgA,p_before_id:randomUUID()},tokenA),'22023');
    sql("DO $$ BEGIN BEGIN UPDATE public.finance_operations SET memo='bad'; RAISE EXCEPTION 'Mutable operation'; EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END; BEGIN DELETE FROM public.finance_operations; RAISE EXCEPTION 'Deletable operation'; EXCEPTION WHEN SQLSTATE '55000' THEN NULL; END; END; $$;");
  });
  await run('concurrent archive serializes with account operations',async()=>{
    const target=await account('Concurrent archive');const before=counts();
    const archive=archiveAfterLock(target);await archive.locked;
    const result=await call('/rpc/finance_record_transaction',args('income','1',target),tokenA);
    await archive.done;denied(result,'55000');assert.equal(counts(),before);
    assert.equal(await balance(target),BigInt(0));
  });
  await run('archived accounts readable, all new operations refused',async()=>{
    const original=(await record(args('income','17'))).operation_id;sql(`UPDATE public.finance_accounts SET archived_at=clock_timestamp() WHERE id='${a}'`);
    denied(await call('/rpc/finance_record_transaction',args(),tokenA),'55000');
    denied(await call('/rpc/finance_record_transaction',args('transfer','1',b,a),tokenA),'55000');
    denied(await call('/rpc/finance_cancel_operation',cancelArgs(original),tokenA),'55000');
    denied(await call('/rpc/finance_correct_operation',correctArgs(original),tokenA),'55000');
    assert(expect(await call('/rpc/finance_list_transactions',{p_org_id:orgA,p_account_id:a},tokenA),200).length>0);
    assert((await balances()).find(x=>x.id===a).archived_at);
  });
  await run('direct table writes and private command execution remain blocked',async()=>{
    for(const table of ['finance_operations','finance_transactions','finance_command_receipts','finance_accounts']) {
      for(const method of ['POST','PATCH','DELETE']){const r=await call('/'+table,method==='DELETE'?undefined:{},tokenA,method);assert([403,404].includes(r.status));}
    }
    expect(await call('/rpc/execute_command',{},tokenA),404,'PGRST202');
    assert.equal(sql(`SELECT count(*) FROM public.finance_operations WHERE user_id <> '${user(1)}'`).trim(),'0');
  });
  console.log(`PASS ${groups} ledger integration groups`);
}
