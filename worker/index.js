// Runtime bootstrap only: no payment creation or order mutation until integration is verified.
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/api/zpay/health") {
      if (request.method !== "GET" && request.method !== "HEAD")
        return new Response(null,{status:405,headers:{Allow:"GET, HEAD"}});
      return new Response(request.method === "HEAD" ? null : JSON.stringify({service:"zpay",runtime:true,acceptingPayments:false}),{
        headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}
      });
    }
    if (path === "/api/zpay" || path.startsWith("/api/zpay/")) {
      return new Response(JSON.stringify({error:"PAYMENT_NOT_ENABLED"}),{status:503,headers:{"Content-Type":"application/json","Cache-Control":"no-store"}});
    }
    return env.ASSETS.fetch(request);
  }
};
