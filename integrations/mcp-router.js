'use strict';
const {StreamableHTTPServerTransport}=require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const {createPsiMcpServer}=require('./mcp-server');
const {IntegrationError}=require('./catalog-service');
const {randomUUID}=require('node:crypto');
// Isolated server-to-server router; not mounted on PSI production.
// Every POST is authenticated anew; no session or client-supplied grant.
function createMcpRouter({express,authenticate,services,allowedHosts,audit=()=>{},maxConcurrent=4}={}){
 if(!express||typeof authenticate!=='function'||!services||!Array.isArray(allowedHosts)||!allowedHosts.length||allowedHosts.some(h=>typeof h!=='string'||!h||h.includes('*'))||!Number.isInteger(maxConcurrent)||maxConcurrent<1||maxConcurrent>32)throw new TypeError('explicit MCP configuration required');
 const hosts=new Set(allowedHosts.map(h=>h.toLowerCase()));
 const router=express.Router();let inFlight=0;
 function error(res,status,message){
  return res.status(status).json({jsonrpc:'2.0',id:null,error:{code:-32000,message}});
 }
 router.use((req,res,next)=>{
  res.set('Cache-Control','private, no-store');res.set('X-Content-Type-Options','nosniff');res.set('X-Request-Id',randomUUID());
  // No browser-origin traffic. Host must be explicitly allowlisted.
  if(req.get('Origin')!==undefined||!hosts.has(String(req.get('Host')||'').toLowerCase()))return error(res,403,'FORBIDDEN');
  next();
 });
 router.all('/',(req,res,next)=>{
  if(req.method!=='POST'){res.set('Allow','POST');return error(res,405,'METHOD_NOT_ALLOWED')}
  if(inFlight>=maxConcurrent){res.set('Retry-After','1');return error(res,503,'BUSY')}
  next();
 },express.json({limit:'32kb',strict:true}),async(req,res)=>{
  if(inFlight>=maxConcurrent){res.set('Retry-After','1');return error(res,503,'BUSY')}
  inFlight++;let server,transport;
  try{
   const grant=await authenticate(req.get('Authorization'));
   server=createPsiMcpServer({...services,grant,audit});
   transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
   await server.connect(transport);
   await transport.handleRequest(req,res,req.body);
  }catch(e){
   if(!res.headersSent){
    const status=e instanceof IntegrationError&&[401,403].includes(e.status)?e.status:500;
    if(status===401)res.set('WWW-Authenticate','Bearer');
    error(res,status,status===401?'UNAUTHENTICATED':status===403?'FORBIDDEN':'INTERNAL_ERROR');
   }else if(!res.writableEnded)res.end();
  }finally{
   try{if(server)await server.close();else if(transport)await transport.close()}catch(_){}
   inFlight--;
  }
 });
 router.use((err,req,res,next)=>{
  if(res.headersSent)return next(err);
  return error(res,err.status===413?413:400,err.status===413?'PAYLOAD_TOO_LARGE':'INVALID_REQUEST');
 });
 return router;
}
module.exports={createMcpRouter};
