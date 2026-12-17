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
