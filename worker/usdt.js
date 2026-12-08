export const usdtNetworks = {
  polygon: {
    recipient: "0xe6049db2f922f382df2f62c2bee07e6c290dd62b",
    recipientHex: "e6049db2f922f382df2f62c2bee07e6c290dd62b",
    contract: "0xc2132d05d31c914a87c6611c10748aeb04b58e8f",
  },
  tron: {
    recipient: "TSgS8ZTxByesTvMFnbWqzD1Pc5DvKkXZ21",
    recipientHex: "b74e06dbdf8edab59d75513b480e43ef03b1563d",
    contract: "a614f803b6fd780986a42c78ec9c7f77e6ded13c",
    contractBase58: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
  },
};
const transfer = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const polygon = "https://polygon-bor-rpc.publicnode.com";
const tron = "https://api.trongrid.io";
const frankfurter = "https://api.frankfurter.dev/v1/latest?base=USD&symbols=CNY";
const hex = value => String(value ?? "").toLowerCase().replace(/^0x/,"");
export const txHash = /^[a-f0-9]{64}$/;

async function chainJson(readJson,url,body) {
  const result=await readJson(url,body===undefined ? {timeout:8500} :
    {timeout:8500,method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  if(!result.ok || result.data?.error)throw new Error("CHAIN_UNAVAILABLE");
  return result.data;
}

function rpc(readJson,method,params) {
  return chainJson(readJson,polygon,{jsonrpc:"2.0",id:1,method,params}).then(value=>value.result);
}

export function transfersTo(log,network,units) {
  const {contract,recipientHex}=usdtNetworks[network];
  const topic=hex(log?.topics?.[2]);
  const amount=hex(log?.data);
  return log?.removed!==true && hex(log?.address)===hex(contract) &&
    hex(log?.topics?.[0])===transfer && /^0{24}[a-f0-9]{40}$/.test(topic) && topic.slice(-40)===recipientHex &&
    /^[a-f0-9]{64}$/.test(amount) && BigInt("0x"+amount)===BigInt(units);
}

export async function verifyUsdtTransfer(readJson,quote,txid) {
  const info=usdtNetworks[quote.network];
  if(!info || quote.recipient!==info.recipient || !txHash.test(txid))return null;
  let mined;
  if(quote.network==="polygon"){
    const [receipt,finalized]=await Promise.all([
      rpc(readJson,"eth_getTransactionReceipt",["0x"+txid]),
      rpc(readJson,"eth_getBlockByNumber",["finalized",false]),
    ]);
    if(!receipt || !finalized || hex(receipt.transactionHash)!==txid || receipt.status!=="0x1" ||
      !receipt.blockNumber || !finalized.number || BigInt(receipt.blockNumber)>BigInt(finalized.number) ||
      !receipt.logs?.some(log=>transfersTo(log,quote.network,quote.amount_units)))return null;
    const block=await rpc(readJson,"eth_getBlockByHash",[receipt.blockHash,false]);
    if(!block || block.hash!==receipt.blockHash || !block.timestamp)return null;
    mined=Number(BigInt(block.timestamp))*1000;
  }else{
    const result=await chainJson(readJson,tron+"/walletsolidity/gettransactioninfobyid",{value:txid});
    if(hex(result?.id)!==txid || result.receipt?.result!=="SUCCESS" ||
      !result.log?.some(log=>transfersTo(log,quote.network,quote.amount_units)))return null;
    mined=Number(result.blockTimeStamp);
  }
  if(!Number.isFinite(mined) || mined<Math.floor(Date.parse(quote.created_at)/1000)*1000 || mined>Date.parse(quote.expires_at))return null;
  return new Date(mined).toISOString();
}

let rateCache;
export async function usdtRate(env,readJson) {
  if(env.USDT_CNY_RATE){
    const fixed=Number(env.USDT_CNY_RATE);
    if(Number.isFinite(fixed) && fixed>=1 && fixed<=20)return fixed;
    throw new Error("RATE_INVALID");
  }
  if(rateCache?.expires>Date.now())return rateCache.rate;
  const data=await chainJson(readJson,frankfurter);
  const rate=Number(data?.rates?.CNY);
  const timestamp=Date.parse(data?.date);
  if(!Number.isFinite(rate) || rate<1 || rate>20 || !Number.isFinite(timestamp) ||
    Math.abs(Date.now()-timestamp)>5*86400000)throw new Error("RATE_UNAVAILABLE");
  rateCache={rate,expires:Date.now()+3600000};
  return rate;
}

export async function recordUsdt(db,readJson,quote,txid) {
  const mined=await verifyUsdtTransfer(readJson,quote,txid);
  return mined ? await db("rpc/usdt_confirm_transfer",{
    _order:quote.order_id,_network:quote.network,_txid:txid,_units:quote.amount_units,
    _recipient:quote.recipient,_mined:mined,
  }) : false;
}

async function recentPayments(readJson,network) {
  const {recipient,recipientHex,contract,contractBase58}=usdtNetworks[network];
  if(network==="tron"){
    const params=new URLSearchParams({only_confirmed:"true",only_to:"true",contract_address:contractBase58,limit:"50"});
    const result=await chainJson(readJson,tron+"/v1/accounts/"+recipient+"/transactions/trc20?"+params);
    return (result.data??[]).filter(row=>row.to===recipient && row.type==="Transfer" && row.token_info?.address===contractBase58)
      .map(row=>[hex(row.transaction_id),String(row.value)]);
  }
  const block=await rpc(readJson,"eth_getBlockByNumber",["finalized",false]);
  const height=BigInt(block.number);
  const logs=await rpc(readJson,"eth_getLogs",[{fromBlock:"0x"+(height-450n).toString(16),toBlock:block.number,
    address:contract,topics:["0x"+transfer,null,"0x"+recipientHex.padStart(64,"0")]}]);
  return (logs??[]).filter(log=>!log.removed && /^[a-f0-9]{64}$/.test(hex(log.data)))
    .map(log=>[hex(log.transactionHash),BigInt(log.data).toString()]);
}

export async function sweepUsdt(db,readJson,onPayment) {
  const quotes=await db("rpc/usdt_pending_quotes",{});
  for(const network of Object.keys(usdtNetworks)){
    const matching=new Map(quotes.filter(q=>q.network===network).map(q=>[String(q.amount_units),q]));
    if(!matching.size)continue;
    try{
      for(const [id,units] of await recentPayments(readJson,network)){
        const quote=matching.get(units);
        if(quote && txHash.test(id) && await recordUsdt(db,readJson,quote,id)){
          matching.delete(units);
          await onPayment(quote.order_id);
        }
      }
    }catch{console.warn("USDT reconciliation deferred",network);}
  }
}

export function usdtConfiguration(env) {
  return {
    enabled: env.USDT_ENABLED === "true" && Boolean(env.SUPABASE_SERVICE_ROLE_KEY?.trim()),
    rateMode: env.USDT_CNY_RATE ? "fixed" : "reference",
    networks: Object.fromEntries(Object.entries(usdtNetworks).map(([id, network]) => [id, network.recipient])),
  };
}

export async function checkUsdtSources(env, readJson) {
  const [polygonBlock, tronBlock, rate] = await Promise.allSettled([
    rpc(readJson, "eth_getBlockByNumber", ["finalized", false]),
    chainJson(readJson, tron + "/walletsolidity/getnowblock", {}),
    usdtRate(env, readJson),
  ]);
  return {
    polygon: polygonBlock.status === "fulfilled" && /^0x[0-9a-f]+$/i.test(polygonBlock.value?.number ?? ""),
    tron: tronBlock.status === "fulfilled" && Number.isSafeInteger(tronBlock.value?.block_header?.raw_data?.number),
    rate: rate.status === "fulfilled" ? rate.value : null,
  };
}
