import assert from "node:assert/strict";
import test from "node:test";
import { transfersTo, usdtNetworks, verifyUsdtTransfer } from "./usdt.js";

const txid = "1".repeat(64);
const units = 12340001;
const time = 1800000000000;
const topic = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const log = network => ({
  address: usdtNetworks[network].contract,
  topics: [topic, "0".repeat(64), usdtNetworks[network].recipientHex.padStart(64,"0")],
  data: units.toString(16).padStart(64,"0"),
});

test("USDT checks the known contract, recipient and exact integer amount", () => {
  for(const network of ["polygon","tron"]){
    const event=log(network);
    assert.equal(transfersTo(event,network,units),true);
    assert.equal(transfersTo(event,network,units+1),false);
    assert.equal(transfersTo({...event,address:"2".repeat(40)},network,units),false);
    assert.equal(transfersTo({...event,topics:[topic,"0".repeat(64),"3".repeat(64)]},network,units),false);
    assert.equal(transfersTo({...event,removed:true},network,units),false);
  }
});

test("TRON requires success from its confirmed-state endpoint and the payment window",async()=>{
  const quote={network:"tron",recipient:usdtNetworks.tron.recipient,amount_units:units,
    created_at:new Date(time-5000).toISOString(),expires_at:new Date(time+5000).toISOString()};
  const response=async url=>{
    assert.ok(url.endsWith("/walletsolidity/gettransactioninfobyid"));
    return {ok:true,data:{id:txid,receipt:{result:"SUCCESS"},log:[log("tron")],blockTimeStamp:time}};
  };
  assert.equal(await verifyUsdtTransfer(response,quote,txid),new Date(time).toISOString());
  assert.equal(await verifyUsdtTransfer(response,{...quote,expires_at:new Date(time-1).toISOString()},txid),null);
});

test("Polygon refuses receipts above the finalized block",async()=>{
  const quote={network:"polygon",recipient:usdtNetworks.polygon.recipient,amount_units:units,
    created_at:new Date(time-5000).toISOString(),expires_at:new Date(time+5000).toISOString()};
  const response=async(_url,options)=>{
    const {method}=JSON.parse(options.body);
    const result=method==="eth_getTransactionReceipt"
      ? {transactionHash:"0x"+txid,status:"0x1",blockNumber:"0x102",logs:[log("polygon")]}
      : {number:"0x101"};
    return {ok:true,data:{result}};
  };
  assert.equal(await verifyUsdtTransfer(response,quote,txid),null);
});

test("USDT diagnostics report configured addresses and independent provider failures", async () => {
  const { usdtConfiguration, checkUsdtSources } = await import("./usdt.js");
  assert.equal(usdtConfiguration({ USDT_ENABLED: "true" }).enabled,false);
  const env={USDT_ENABLED:"true",SUPABASE_SERVICE_ROLE_KEY:"fixture",USDT_CNY_RATE:"7"};
  assert.deepEqual(usdtConfiguration(env), {
    enabled:true,rateMode:"fixed",
    networks:{polygon:usdtNetworks.polygon.recipient,tron:usdtNetworks.tron.recipient},
  });
  const outcome=await checkUsdtSources(env,async url=>{
    if(url.includes("trongrid"))throw new Error("fixture outage");
    return {ok:true,data:{result:{number:"0x2a"}}};
  });
  assert.deepEqual(outcome,{polygon:true,tron:false,rate:7});
});

test("wallet rotation validates checksums and preserves the quote destination",async()=>{
  const {walletHex}=await import("./usdt.js");
  for(const [network,wallet] of Object.entries(usdtNetworks))
    assert.equal(await walletHex(network,wallet.recipient),wallet.recipientHex);
  assert.equal(await walletHex("tron",usdtNetworks.tron.recipient.slice(0,-1)+"1"),null);
  assert.equal(await walletHex("polygon",usdtNetworks.tron.recipient),null);
  const old="0xe6049db2f922f382df2f62c2bee07e6c290dd62b";
  const event=log("polygon");
  const response=async(_,options)=>{
    const {method}=JSON.parse(options.body);
    const result={
      eth_getTransactionReceipt:{transactionHash:"0x"+txid,status:"0x1",blockNumber:"0x10",blockHash:"0xab",logs:[event]},
      eth_getBlockByNumber:{number:"0x11"},
      eth_getBlockByHash:{hash:"0xab",timestamp:String(time/1000)}
    }[method];
    return {ok:true,data:{result}};
  };
  const quote={network:"polygon",recipient:usdtNetworks.polygon.recipient,amount_units:units,
    created_at:new Date(time-5000).toISOString(),expires_at:new Date(time+5000).toISOString()};
  assert.equal(await verifyUsdtTransfer(response,quote,txid),new Date(time).toISOString());
  quote.recipient=old;
  assert.equal(await verifyUsdtTransfer(response,quote,txid),null);
  event.topics[2]=old.slice(2).padStart(64,"0");
  assert.equal(await verifyUsdtTransfer(response,quote,txid),new Date(time).toISOString());
});

test("a fee deduction is visible for review but cannot authorize automatic payment", async () => {
  const { reviewUsdtTransfer, recordUsdt } = await import("./usdt.js");
  const quote={network:"tron",recipient:usdtNetworks.tron.recipient,amount_units:units+1500000,
    created_at:new Date(time-5000).toISOString(),expires_at:new Date(time+5000).toISOString()};
  const data={id:txid,receipt:{result:"SUCCESS"},log:[log("tron")],blockTimeStamp:time};
  const chain=async()=>({ok:true,data});
  assert.equal(await recordUsdt(()=>assert.fail("must not auto-confirm"),chain,quote,txid),false);
  assert.deepEqual(await reviewUsdtTransfer(chain,quote,txid),{
    txid,received_units:units,difference_units:1500000,mined_at:new Date(time).toISOString(),
  });
  for(const logs of [[],[log("tron"),log("tron")],[{...log("tron"),data:"0".repeat(64)}],
    [{...log("tron"),address:"0".repeat(40)}],[{...log("tron"),removed:true}]]){
    data.log=logs;
    assert.equal(await reviewUsdtTransfer(chain,quote,txid),null);
  }
  data.log=[log("tron")];
  data.blockTimeStamp=time+5001;
  assert.equal(await reviewUsdtTransfer(chain,quote,txid),null);
});

test("admin delivery authenticates, previews without writing and rechecks the transfer on submit",async t=>{
  const {default:worker}=await import("./index.js");
  const order="ZH20261223ABCDEF";
  const origin="https://store.test";
  const quote={network:"tron",recipient:usdtNetworks.tron.recipient,amount_units:units+1500000,
    amount_cny:90,created_at:new Date(time-5000).toISOString(),expires_at:new Date(time+5000).toISOString()};
  const transfer={id:txid,receipt:{result:"SUCCESS"},log:[log("tron")],blockTimeStamp:time};
  let admin=false;
  const writes=[];
  t.mock.method(globalThis,"fetch",async(url,options)=>{
    if(url.endsWith("/auth/v1/user"))return Response.json({id:"operator"});
    if(url.includes("/user_roles?"))return Response.json(admin?[{role:"admin"}]:[]);
    if(url.endsWith("/worker_site_denied"))return Response.json(false);
    if(url.endsWith("/worker_admin_usdt_receipt"))return Response.json(quote);
    if(url.endsWith("/walletsolidity/gettransactioninfobyid"))return Response.json(transfer);
    if(url.endsWith("/worker_admin_usdt_text_delivery")){
      writes.push(JSON.parse(options.body));
      return Response.json("delivered");
    }
    throw new Error("unexpected request");
  });
  const post=(path,fields,source=origin)=>worker.fetch(new Request(origin+"/api/zpay/admin/usdt/"+path,{
    method:"POST",headers:{Origin:source,Authorization:"Bearer fixture","Content-Type":"application/json"},
    body:JSON.stringify({order,txid:"0x"+txid,...fields}),
  }),{SUPABASE_SERVICE_ROLE_KEY:"fixture"},{});
  assert.equal((await post("receipt",{})).status,403);
  admin=true;
  assert.equal((await post("deliver",{},"https://other.test")).status,403);
  const preview=await (await post("receipt",{})).json();
  assert.equal(preview.received_units,units);
  assert.equal(preview.difference_units,1500000);
  const payload={...preview,body:"  sample  ",confirmed:true,_actor:"untrusted"};
  assert.equal((await post("deliver",{...payload,confirmed:false})).status,400);
  assert.equal((await post("deliver",{...payload,received_units:units+1})).status,409);
  assert.equal((await post("deliver",{...payload,amount_cny:1})).status,409);
  transfer.receipt.result="FAILED";
  assert.equal((await post("deliver",payload)).status,422);
  assert.equal(writes.length,0);
  transfer.receipt.result="SUCCESS";
  assert.deepEqual(await (await post("deliver",payload)).json(),{delivered:true});
  assert.deepEqual(writes,[{_actor:"operator",_order:order,_body:"sample",_network:"tron",_recipient:quote.recipient,
    _txid:txid,_quoted_units:quote.amount_units,_amount_cny:90,_received_units:units,_mined:new Date(time).toISOString()}]);
});
