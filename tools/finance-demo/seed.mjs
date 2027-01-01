import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve, relative, isAbsolute, join } from "node:path";
import { createClient } from "@supabase/supabase-js";

// Deliberately fixed: running this tool against another origin is forbidden.
const url = process.env.HEGON_DEMO_URL;
assert.equal(url, "http://127.0.0.1:55321", "Only the existing HEGON Dev API is permitted");
const privateDir = resolve(process.env.HEGON_DEMO_PRIVATE_DIR || "");
const relativeDir = relative(process.cwd(), privateDir);
assert.ok(isAbsolute(relativeDir) || relativeDir.startsWith(".."), "Credentials must be outside the repository");
assert.ok(process.env.HEGON_DEMO_PRIVATE_DIR && existsSync(privateDir), "Create an ACL-protected private directory first");
assert.ok(process.env.HEGON_DEMO_ADMIN_KEY && process.env.HEGON_DEMO_ANON_KEY, "Local API keys required");
const options = { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: (input, init) => {
  const target = new URL(typeof input === "string" ? input : input.url ?? input.toString());
  assert.equal(target.origin, url, "Network target must stay local");
  return fetch(input, { ...init, redirect: "error" });
} } };
const admin = createClient(url, process.env.HEGON_DEMO_ADMIN_KEY, options);
const db = createClient(url, process.env.HEGON_DEMO_ANON_KEY, options);
const unwrap = ({data, error}) => { if (error) throw new Error(error.code + ": " + error.message); return data; };
const file = join(privateDir, "credentials.PRIVATE.json");
const email = "finance-demo-v1@hegon-local.invalid";
const credentials = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {url, email, password: randomBytes(32).toString("base64url")};
assert.equal(credentials.url, url); assert.equal(credentials.email, email);
if (!existsSync(file)) writeFileSync(file, JSON.stringify(credentials), { flag: "wx", mode: 0o600 });
let users = []; let page = 1;
while (true) { const result = unwrap(await admin.auth.admin.listUsers({page, perPage:100})); users.push(...result.users); if (result.users.length < 100) break; page++; }
let user = users.find(u => u.email === email);
if (!user) user = unwrap(await admin.auth.admin.createUser({ email, password: credentials.password, email_confirm: true,
  app_metadata: { hegon_finance_demo: "v1" }, user_metadata: { full_name: "Finance Demo" } })).user;
assert.equal(user.app_metadata.hegon_finance_demo, "v1", "Refusing an unrelated existing identity");
unwrap(await db.auth.signInWithPassword({email, password: credentials.password}));
let profile = unwrap(await admin.from("profiles").select("id,is_demo").eq("id", user.id).maybeSingle());
if (!profile) profile = unwrap(await admin.from("profiles").insert({id:user.id, email, full_name:"Finance Demo", is_demo:false}).select("id,is_demo").single());
assert.equal(profile.is_demo, false, "Do not bypass the public read-only demo restriction");
let memberships = unwrap(await db.from("memberships").select("org_id").eq("user_id",user.id));
assert.ok(memberships.length <= 1, "Ambiguous demo organization");
let orgId = memberships[0]?.org_id;
if (!orgId) {
  let org = unwrap(await admin.from("organizations").select("id").eq("slug","finance-demo-v1").maybeSingle());
  if (!org) org = unwrap(await admin.from("organizations").insert({name:"Finance Demo V1",slug:"finance-demo-v1",plan:"free"}).select("id").single());
  const others = unwrap(await admin.from("memberships").select("user_id").eq("org_id",org.id));
  assert.equal(others.length,0,"Demo organization already has an owner");
  unwrap(await admin.from("memberships").insert({org_id:org.id,user_id:user.id,role:"owner"})); orgId=org.id;
}
let workspaces = unwrap(await db.from("workspaces").select("id").eq("user_id",user.id).eq("org_id",orgId));
assert.ok(workspaces.length <= 1, "Unexpected demo workspaces");
if (!workspaces.length) unwrap(await db.from("workspaces").insert({name:"Finance Demo",user_id:user.id,org_id:orgId,position:1}));
const key = (label) => {const h = createHash("sha256").update("hegon-finance-demo-v1/"+label).digest("hex");return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`;};
const rpc = async (name,payload) => unwrap(await db.rpc(name,payload));
const accountDefs = [["LCL Everyday","bank","135000"],["Revolut","bank","45000"],["Savings","bank","280000"],["Cash","cash","8000"],["Travel","bank","0"]];
const accounts=[];
for (const [name,kind,opening] of accountDefs) {
 const r=await rpc("finance_create_account",{p_org_id:orgId,p_operation_key:key(name),p_name:name,p_kind:kind,p_opened_on:"2026-07-01",p_opening_minor:opening});accounts.push(r.account_id);
}
const expenses = [
 [2,0,72100,"Maison Habitat - Monthly rent"],[3,0,3900,"Fibre Connect - Internet"],[4,0,1599,"Streambox - Subscription"],
 [5,0,6450,"City Market - Groceries"],[6,1,1280,"Atelier Cafe"],[7,1,1450,"Metro Mobilite"],[8,0,4250,"Fresh Basket"],
 [9,1,2490,"Bistro des Amis"],[10,0,2750,"Pharmacie Centrale"],[11,1,1299,"Music Studio - Subscription"],
 [12,0,5900,"Maison Mode"],[13,1,1800,"Cinema Lumiere"],[14,0,5250,"City Market - Groceries"],
 [15,1,1190,"Atelier Cafe"],[16,0,4800,"Energie Locale"],[17,0,3200,"Club Forme"],[18,1,2850,"Bistro des Amis"],
 [19,0,3890,"Fresh Basket"],[20,1,2200,"Librairie du Parc"],[21,1,1950,"Metro Mobilite"],[22,0,2450,"Petite Maison"],
 [23,1,1630,"Boulangerie Leon"],[24,0,4200,"Jardin Bio"],[25,1,3200,"Table du Marche"],[26,1,890,"Atelier Cafe"],
 [27,0,3690,"City Market - Groceries"],[28,1,2600,"Musee des Arts"],[28,1,750,"Kiosque Central"]
];
const commands=[];
for(let month=7;month<=12;month++) {
 const date=d=>`2026-${String(month).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
 commands.push({label:`salary-${month}`,kind:"income",a:0,amount:230000,date:date(1),memo:"Studio Horizon - Salary"});
 for(const [i,[day,a,amount,memo]] of expenses.entries()) commands.push({label:`expense-${month}-${i}`,kind:"expense",a,amount:amount+(i>2?(month-7)*37:0),date:date(day),memo});
 commands.push({label:`revolut-${month}`,kind:"transfer",a:0,d:1,amount:45000,date:date(1),memo:"Monthly everyday spending"},
 {label:`saving-${month}`,kind:"transfer",a:0,d:2,amount:20000,date:date(3),memo:"Monthly savings transfer"},
 {label:`travel-${month}`,kind:"transfer",a:0,d:4,amount:10000,date:date(4),memo:"Travel fund transfer"});
 if(month===8||month===12) commands.push({label:`trip-${month}`,kind:"expense",a:4,amount:18500,date:date(21),memo:"Rail Europe - Weekend trip"});
}
const expected = new Map(accounts.map((id,i)=>[id,BigInt(accountDefs[i][2])]));
let cancelled;
for (const command of commands) {
 const payload={p_org_id:orgId,p_operation_key:key(command.label),p_kind:command.kind,p_account_id:accounts[command.a],
 p_destination_account_id:command.d===undefined?null:accounts[command.d],p_amount_minor:String(command.amount),p_effective_on:command.date,p_memo:command.memo};
 const r=await rpc("finance_record_transaction",payload);
 const sign=command.kind==="income"?1n:-1n;
 expected.set(accounts[command.a],expected.get(accounts[command.a])+sign*BigInt(command.amount));
 if(command.d!==undefined)expected.set(accounts[command.d],expected.get(accounts[command.d])+BigInt(command.amount));
 if(command.label==="expense-12-26")cancelled={command,result:r};
}
assert.ok(cancelled?.result.operation_id,"Cancellation target receipt missing");
await rpc("finance_cancel_operation",{p_org_id:orgId,p_operation_key:key("cancel-december-museum"),p_operation_id:cancelled.result.operation_id});
expected.set(accounts[cancelled.command.a],expected.get(accounts[cancelled.command.a])+BigInt(cancelled.command.amount));
const actual=await rpc("finance_list_accounts",{p_org_id:orgId});assert.equal(actual.length,5);
for(const a of actual) assert.equal(a.balance_minor,expected.get(a.id)?.toString(),"Ledger balance mismatch");
writeFileSync(join(privateDir,"manifest.PRIVATE.json"),JSON.stringify({version:1,url,userId:user.id,orgId,accounts,commands:commands.length,expectedBalances:Object.fromEntries([...expected].map(([id,v])=>[id,v.toString()]))},null,2));
console.log(JSON.stringify({accounts:5,commands:commands.length,cancellations:1,ledgerRows:5+commands.length+18+1,balances:"PASS",seed:"PASS"}));
