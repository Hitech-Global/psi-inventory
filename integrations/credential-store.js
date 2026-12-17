'use strict';
const {randomBytes}=require('node:crypto');
const {hashToken}=require('./service-auth');
const {normalizeGrant}=require('./grants');
const {IntegrationError}=require('./catalog-service');
// Additive schema; deploy only through an approved migration. Compatible with SQLite and PostgreSQL.
const SCHEMA = `CREATE TABLE IF NOT EXISTS integration_credentials (
 credential_id TEXT PRIMARY KEY,
 issue_request_id TEXT UNIQUE,
 client_id TEXT NOT NULL,
 token_hash TEXT NOT NULL,
 scopes_json TEXT NOT NULL,
 brands_json TEXT NOT NULL,
 locations_json TEXT NOT NULL DEFAULT '[]',
 countries_json TEXT NOT NULL DEFAULT '[]',
 created_at_ms BIGINT NOT NULL,
 expires_at_ms BIGINT NOT NULL,
 revoked_at_ms BIGINT,
 active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1))
)`;
const MAX_TTL=90*24*60*60*1000;
const identifier=/^[a-zA-Z0-9_-]{1,100}$/;
function invalid(){return new IntegrationError('INVALID_INPUT',400)}
function parseList(raw){try {const a=JSON.parse(raw);return Array.isArray(a)?a:[]}catch(_){return []}}
function safeInteger(v){if(typeof v==='string' && !/^\d+$/.test(v)) return NaN;return typeof v==='number'||typeof v==='string'?Number(v):NaN}
function createCredentialStore({read,write,authorizeAdmin,now=Date.now}={}){
 if([read,write,authorizeAdmin,now].some(f=>typeof f!=='function'))throw new TypeError('invalid credential store dependencies');
 async function admin(actor){if(await authorizeAdmin(actor)!==true)throw new IntegrationError('FORBIDDEN',403)}
 function timestamp(){const t=now();if(!Number.isSafeInteger(t)||t<0)throw Error('invalid clock');return t}
 return Object.freeze({
  async lookup(id){
   if(typeof id!=='string'||!identifier.test(id))return null;
   const rows=await read('SELECT credential_id, client_id, token_hash, scopes_json, brands_json, locations_json, countries_json, expires_at_ms, revoked_at_ms, active FROM integration_credentials WHERE credential_id = ? LIMIT 1',[id]);
   if(rows.length!==1)return null;
   const r=rows[0];
   return {credential_id:r.credential_id,client_id:r.client_id,token_hash:r.token_hash,
    scopes:parseList(r.scopes_json),brands:parseList(r.brands_json),locations:parseList(r.locations_json),countries:parseList(r.countries_json),expires_at_ms:safeInteger(r.expires_at_ms),
    revoked_at:r.revoked_at_ms===null?null:safeInteger(r.revoked_at_ms),active:r.active===1};
  },
  async issue(actor,{client_id,scopes,brands,locations=[],countries=[],ttl_ms,issue_request_id=null}={}){
   await admin(actor);
   const grant=normalizeGrant(scopes,brands,locations,countries);
   if(issue_request_id!==null&&(typeof issue_request_id!=='string'||!(/^[a-f0-9]{32}$/i.test(issue_request_id)||/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(issue_request_id))))throw invalid();
   if(typeof client_id!=='string'||!identifier.test(client_id)||!grant||!Number.isSafeInteger(ttl_ms)||ttl_ms<60000||ttl_ms>MAX_TTL)throw invalid();
   const created=timestamp(), expires=created+ttl_ms;
   if(!Number.isSafeInteger(expires))throw invalid();
   const id=randomBytes(18).toString('base64url'),token='psi_v1.'+id+'.'+randomBytes(32).toString('base64url');
   await write('INSERT INTO integration_credentials (credential_id,client_id,token_hash,scopes_json,brands_json,locations_json,countries_json,created_at_ms,expires_at_ms,issue_request_id) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(issue_request_id) DO NOTHING',[id,client_id,hashToken(token),JSON.stringify(grant.scopes),JSON.stringify(grant.brands),JSON.stringify(grant.locations),JSON.stringify(grant.countries),created,expires,issue_request_id]);
   if(issue_request_id!==null){
    const rows=await read('SELECT credential_id FROM integration_credentials WHERE issue_request_id=?',[issue_request_id]);
    if(rows.length!==1||rows[0].credential_id!==id)throw new IntegrationError('ISSUE_ALREADY_PROCESSED',409);
   }
   return {credential_id:id,client_id,token,...grant,expires_at_ms:expires};
  },
  async revoke(actor,id){
   await admin(actor);
   if(typeof id!=='string'||!identifier.test(id))throw invalid();
   await write('UPDATE integration_credentials SET active = 0, revoked_at_ms = ? WHERE credential_id = ? AND active = 1',[timestamp(),id]);
  },
  async list(actor,{limit=50,offset=0}={}){
   await admin(actor);
   if(!Number.isInteger(limit)||limit<1||limit>100||!Number.isInteger(offset)||offset<0||offset>10000)throw invalid();
   const rows=await read('SELECT credential_id, client_id, scopes_json, brands_json, locations_json, countries_json, created_at_ms, expires_at_ms, revoked_at_ms, active FROM integration_credentials ORDER BY created_at_ms DESC, credential_id LIMIT ? OFFSET ?',[limit,offset]);
   return rows.map(r=>({credential_id:r.credential_id,client_id:r.client_id,scopes:parseList(r.scopes_json),brands:parseList(r.brands_json),locations:parseList(r.locations_json),countries:parseList(r.countries_json),created_at_ms:safeInteger(r.created_at_ms),expires_at_ms:safeInteger(r.expires_at_ms),revoked_at_ms:r.revoked_at_ms===null?null:safeInteger(r.revoked_at_ms),active:r.active===1}));
  }
 });
}
module.exports={SCHEMA,createCredentialStore};
