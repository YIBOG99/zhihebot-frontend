export const usdtNetworks = {
  polygon: {
    recipient: "0xabd616cb63d86a4904a761343c434c5d41f9cd13",
    recipientHex: "abd616cb63d86a4904a761343c434c5d41f9cd13",
    contract: "0xc2132d05d31c914a87c6611c10748aeb04b58e8f",
  },
  tron: {
    recipient: "TQYdpZKzUCrbGpuPgjrTerKwG5pAbapQtr",
    recipientHex: "9fe4349d91704f12204a4d747141961e75371e6b",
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
  const result=await readJson(url,body===undefined ? {timeout:8500,cache:"no-store"} :
    {timeout:8500,method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  if(!result.ok || result.data?.error)throw new Error("CHAIN_UNAVAILABLE");
  return result.data;
}

function rpc(readJson,method,params) {
  return chainJson(readJson,polygon,{jsonrpc:"2.0",id:1,method,params}).then(value=>value.result);
}

export async function walletHex(network,address) {
  if(typeof address!=="string")return null;
  if(network==="polygon")return /^0x[0-9a-f]{40}$/i.test(address) && !/^0x0{40}$/i.test(address) ? hex(address) : null;
  if(network!=="tron" || !/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(address))return null;
  let n=0n;
  for(const char of address)n=n*58n+BigInt("123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz".indexOf(char));
  const raw=n.toString(16);
  if(raw.length!==50 || !raw.startsWith("41") || /^410{40}/.test(raw))return null;
  const payload=Uint8Array.from(raw.slice(0,42).match(/../g),pair=>parseInt(pair,16));
  const sha=bytes=>crypto.subtle.digest("SHA-256",bytes);
  const checksum=new Uint8Array(await sha(await sha(payload)));
  return checksum.slice(0,4).every((v,i)=>v===parseInt(raw.slice(42+2*i,44+2*i),16)) ? raw.slice(2,42) : null;
}

function creditUnits(log,network,recipientHex) {
  const {contract}=usdtNetworks[network];
  const topic=hex(log?.topics?.[2]);
  const amount=hex(log?.data);
  return log?.removed!==true && hex(log?.address)===hex(contract) &&
    hex(log?.topics?.[0])===transfer && /^0{24}[a-f0-9]{40}$/.test(topic) && topic.slice(-40)===recipientHex &&
    /^[a-f0-9]{64}$/.test(amount) ? BigInt("0x"+amount) : null;
}

export function transfersTo(log,network,units,recipientHex=usdtNetworks[network].recipientHex) {
  return creditUnits(log,network,recipientHex)===BigInt(units);
}

async function confirmedCredits(readJson,quote,txid) {
  const target=await walletHex(quote.network,quote.recipient);
  if(!target || !txHash.test(txid))return null;
  let mined, logs;
  if(quote.network==="polygon"){
    const [receipt,finalized]=await Promise.all([
      rpc(readJson,"eth_getTransactionReceipt",["0x"+txid]),
      rpc(readJson,"eth_getBlockByNumber",["finalized",false]),
    ]);
    if(!receipt || !finalized || hex(receipt.transactionHash)!==txid || receipt.status!=="0x1" ||
      !receipt.blockNumber || !finalized.number || BigInt(receipt.blockNumber)>BigInt(finalized.number))return null;
    logs=receipt.logs;
    const block=await rpc(readJson,"eth_getBlockByHash",[receipt.blockHash,false]);
    if(!block || block.hash!==receipt.blockHash || !block.timestamp)return null;
    mined=Number(BigInt(block.timestamp))*1000;
  }else{
    const result=await chainJson(readJson,tron+"/walletsolidity/gettransactioninfobyid",{value:txid});
    if(hex(result?.id)!==txid || result.receipt?.result!=="SUCCESS")return null;
    logs=result.log;
    mined=Number(result.blockTimeStamp);
  }
  if(!Array.isArray(logs) || !Number.isFinite(mined) ||
    !(mined>=Math.floor(Date.parse(quote.created_at)/1000)*1000 && mined<=Date.parse(quote.expires_at)))return null;
  const credits=logs.map(log=>creditUnits(log,quote.network,target)).filter(n=>n!==null && n>0n);
  return {mined:new Date(mined).toISOString(),credits};
}

export async function verifyUsdtTransfer(readJson,quote,txid) {
  const receipt=await confirmedCredits(readJson,quote,txid);
  return receipt?.credits.includes(BigInt(quote.amount_units)) ? receipt.mined : null;
}

// Only the admin flow can consider a mismatch. A batch paying the same
// destination multiple times is ambiguous and cannot be manually assigned.
export async function reviewUsdtTransfer(readJson,quote,txid) {
  const receipt=await confirmedCredits(readJson,quote,txid);
  if(receipt?.credits.length!==1 || !Number.isSafeInteger(quote.amount_units))return null;
  const received=Number(receipt.credits[0]);
  if(!Number.isSafeInteger(received))return null;
  return {txid,received_units:received,difference_units:quote.amount_units-received,mined_at:receipt.mined};
}

export async function usdtRate(env,readJson) {
  if(env.USDT_CNY_RATE){
    const fixed=Number(env.USDT_CNY_RATE);
    if(Number.isFinite(fixed) && fixed>=1 && fixed<=20)return fixed;
    throw new Error("RATE_INVALID");
  }
  const data=await chainJson(readJson,frankfurter);
  const rate=Number(data?.rates?.CNY);
  const timestamp=Date.parse(data?.date);
  if(!Number.isFinite(rate) || rate<1 || rate>20 || !Number.isFinite(timestamp) ||
    Math.abs(Date.now()-timestamp)>5*86400000)throw new Error("RATE_UNAVAILABLE");
  return rate;
}

export async function recordUsdt(db,readJson,quote,txid) {
  const mined=await verifyUsdtTransfer(readJson,quote,txid);
  return mined ? await db("rpc/usdt_confirm_transfer",{
    _order:quote.order_id,_network:quote.network,_txid:txid,_units:quote.amount_units,
    _recipient:quote.recipient,_mined:mined,
  }) : false;
}

async function recentPayments(readJson,network,recipient,recipientHex) {
  const {contract,contractBase58}=usdtNetworks[network];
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
  // Pending quotes retain their original destination across wallet rotations.
  for(const recipient of new Set(quotes.map(q=>q.recipient))){
    const network=quotes.find(q=>q.recipient===recipient).network;
    const target=await walletHex(network,recipient);
    if(!target)continue;
    const matching=new Map(quotes.filter(q=>q.network===network && q.recipient===recipient).map(q=>[String(q.amount_units),q]));
    if(!matching.size)continue;
    try{
      for(const [id,units] of await recentPayments(readJson,network,recipient,target)){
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
