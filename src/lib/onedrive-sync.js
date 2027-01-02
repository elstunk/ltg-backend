import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { deriveCareerArchive, readCareerWorkbook } from './workbook-career.js';

const microsoft = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const graph = 'https://graph.microsoft.com/v1.0';
const permission = 'https://graph.microsoft.com/Files.Read offline_access';
export const syncPath = '/pilot/onedrive/refresh';
const maxBytes = 5 * 1024 * 1024;
const random = () => randomBytes(32).toString('base64url');
const digest = value => createHash('sha256').update(value).digest('base64url');
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

class SyncError extends Error {
  constructor(message,reconnect=false) {
    super(message);
    this.reconnect = reconnect;
  }
}

export function oneDriveConfig(env,origin) {
  const { LTG_ONEDRIVE_CLIENT_ID:clientId, LTG_ONEDRIVE_CLIENT_SECRET:clientSecret,
    LTG_ONEDRIVE_TOKEN_KEY:tokenKey, LTG_ONEDRIVE_SYNC_KEY:syncKey,
    LTG_ONEDRIVE_LEAGUE_ID:league, LTG_ONEDRIVE_WORKBOOK_PATH:path } = env;
  if (!clientId || !clientSecret || !tokenKey || !league || !path) return null;
  const key = Buffer.from(tokenKey ?? '','base64');
  if (!uuid.test(clientId ?? '') || !clientSecret || !/^[1-9]\d{0,9}$/.test(league ?? '') ||
      Number(league)>2147483647 || key.length!==32 || (syncKey && syncKey.length<32) ||
      !path || path.split('/').some(part=>!part || part==='.' || part==='..') ||
      !path.endsWith('.xlsx')) throw new Error('Incomplete OneDrive sync configuration.');
  return {clientId,clientSecret,key,syncKey,leagueId:Number(league),path,
    redirectUri:new URL(`/api/leagues/${league}/onedrive/callback`,origin).href};
}

const seal = (value,key,leagueId) => {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from(String(leagueId)));
  const body = Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),body]).toString('base64');
};

function unseal(value,key,leagueId) {
  const bytes = Buffer.from(value,'base64');
  const decipher = createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));
  decipher.setAAD(Buffer.from(String(leagueId)));
  decipher.setAuthTag(bytes.subarray(12,28));
  return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8');
}

export function isSyncRequest(req,config) {
  return req.method==='POST' && req.url.split('?')[0]===syncPath && !!config?.syncKey &&
    timingSafeEqual(Buffer.from(digest(req.headers.authorization ?? '')),Buffer.from(digest('Bearer '+config.syncKey)));
}

async function downloadBytes(response) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length'))>maxBytes)
    throw new SyncError('The saved workbook could not be downloaded.');
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes>maxBytes) throw new SyncError('The workbook exceeds the sync size limit.');
      chunks.push(next.value);
    }
    return Buffer.concat(chunks,bytes);
  } finally {
    await reader.cancel().catch(()=>{});
  }
}

export function createOneDriveSync(db,config,{ fetch:request=globalThis.fetch, readWorkbook=readCareerWorkbook }={}) {
  if (!config) return null;
  const {leagueId,key,clientId,clientSecret,redirectUri,path} = config;
  const applies = id => Number(id)===leagueId;
  const send = (url,options) => request(url,{...options,redirect:'manual',signal:AbortSignal.timeout(6500)});

  async function token(fields) {
    const response = await send(microsoft+'/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},
      body:new URLSearchParams({client_id:clientId,client_secret:clientSecret,scope:permission,...fields})});
    const value = await response.json().catch(()=>({}));
    if (!response.ok || typeof value.access_token!=='string' || !value.access_token)
      throw new SyncError(value.error==='invalid_grant'?'Microsoft sign-in has expired. Reconnect OneDrive.':
        'Microsoft sign-in could not be completed.',value.error==='invalid_grant');
    return value;
  }

  const graphRead = (route,accessToken,headers={}) =>
    send(graph+route,{headers:{...headers,Authorization:'Bearer '+accessToken}});

  async function begin(userId) {
    const state = random(), verifier = random();
    await db.query(`INSERT INTO ltg_onedrive_authorizations(league_id,user_id,state_digest,code_verifier,expires_at)
      VALUES ($1,$2,$3,$4,now()+interval '10 minutes')
      ON CONFLICT (league_id) DO UPDATE SET user_id=excluded.user_id,state_digest=excluded.state_digest,
        code_verifier=excluded.code_verifier,expires_at=excluded.expires_at`,[leagueId,userId,digest(state),verifier]);
    const url = new URL(microsoft+'/authorize');
    url.search = new URLSearchParams({client_id:clientId,response_type:'code',redirect_uri:redirectUri,
      response_mode:'query',scope:permission,state,code_challenge:digest(verifier),code_challenge_method:'S256',prompt:'select_account'});
    return url.href;
  }

  async function complete(userId,state,code) {
    if (!/^[\w-]{43}$/.test(state ?? '') || typeof code!=='string' || !code || code.length>8000) return false;
    const {rows:[pending]} = await db.query(`DELETE FROM ltg_onedrive_authorizations
      WHERE league_id=$1 AND user_id=$2 AND state_digest=$3 AND expires_at>now() RETURNING code_verifier`,
    [leagueId,userId,digest(state)]);
    if (!pending) return false;
    const auth = await token({grant_type:'authorization_code',code,redirect_uri:redirectUri,code_verifier:pending.code_verifier});
    if (!auth.refresh_token) throw new SyncError('Microsoft did not grant continued read access.');
    const itemResponse = await graphRead('/me/drive/root:/'+path.split('/').map(encodeURIComponent).join('/'),auth.access_token);
    const item = await itemResponse.json().catch(()=>({}));
    if (!itemResponse.ok || !item.file || !item.id || !item.parentReference?.driveId)
      throw new SyncError('The connected OneDrive account could not find the workbook.');
    await db.query(`INSERT INTO ltg_onedrive_connections(league_id,drive_id,item_id,sealed_token)
      VALUES ($1,$2,$3,$4)
      ON CONFLICT (league_id) DO UPDATE SET drive_id=excluded.drive_id,item_id=excluded.item_id,
      sealed_token=excluded.sealed_token,etag=NULL,checked_at=NULL,synced_at=NULL,next_check_at=now(),
      lease_id=NULL,lease_until=NULL,status='connected',error=NULL`,
    [leagueId,item.parentReference.driveId,item.id,seal(auth.refresh_token,key,leagueId)]);
    return true;
  }

  async function status() {
    const {rows:[connection]} = await db.query(`SELECT status,checked_at AS "checkedAt",synced_at AS "syncedAt",error
      FROM ltg_onedrive_connections WHERE league_id=$1`,[leagueId]);
    return {configured:true,status:connection?.status ?? 'disconnected',checkedAt:connection?.checkedAt ?? null,
      syncedAt:connection?.syncedAt ?? null,error:connection?.error ?? null};
  }

  async function refresh(id,{force=false}={}) {
    if (!applies(id)) return false;
    const lease = randomUUID();
    const {rows:[connection]} = await db.query(`UPDATE ltg_onedrive_connections SET lease_id=$2,
      lease_until=now()+interval '2 minutes' WHERE league_id=$1 AND status<>'reconnect'
      AND (lease_until IS NULL OR lease_until<now())
      AND (next_check_at<=now() OR ($3 AND (checked_at IS NULL OR checked_at<now()-interval '30 seconds')))
      RETURNING drive_id,item_id,sealed_token,etag`,[leagueId,lease,force]);
    if (!connection) return false;

    try {
      const refreshToken = unseal(connection.sealed_token,key,leagueId);
      const auth = await token({grant_type:'refresh_token',refresh_token:refreshToken});
      if (auth.refresh_token && auth.refresh_token!==refreshToken)
        await db.query('UPDATE ltg_onedrive_connections SET sealed_token=$3 WHERE league_id=$1 AND lease_id=$2',
          [leagueId,lease,seal(auth.refresh_token,key,leagueId)]);
      const item = '/drives/'+encodeURIComponent(connection.drive_id)+'/items/'+encodeURIComponent(connection.item_id);
      const metadataResponse = await graphRead(item+'?$select=eTag,size',auth.access_token);
      if (!metadataResponse.ok) throw new SyncError('OneDrive could not read the workbook.');
      const metadata = await metadataResponse.json();
      if (!metadata.eTag || !Number.isInteger(metadata.size) || metadata.size>maxBytes)
        throw new SyncError('The workbook size or version could not be verified.');
      const changed = metadata.eTag!==connection.etag;
      if (changed) {
        const content = await graphRead(item+'/content',auth.access_token);
        let download = content;
        if (content.status===302) {
          const location = new URL(content.headers.get('location'));
          if (location.protocol!=='https:' || location.username || location.password)
            throw new SyncError('OneDrive returned an invalid download.');
          download = await send(location);
        }
        const workbook = await readWorkbook(await downloadBytes(download));
        const confirmation = await graphRead(item+'?$select=eTag',auth.access_token);
        if (!confirmation.ok || (await confirmation.json()).eTag!==metadata.eTag)
          throw new SyncError('The workbook changed during the read. LTG will check again.');
        const {rows:[archive]} = await db.query('SELECT snapshot FROM ltg_league_archives WHERE league_id=$1',[leagueId]);
        const {rows:members} = await db.query('SELECT id,team_name FROM ltg_league_members WHERE league_id=$1',[leagueId]);
        let next;
        try {
          next = deriveCareerArchive(workbook,archive?.snapshot,members,new Date().toISOString().slice(0,10));
        } catch (e) {
          throw new SyncError(e.message);
        }
        const updated = await db.query(`WITH archive AS (
          UPDATE ltg_league_archives a SET snapshot=$4 WHERE a.league_id=$1 AND a.snapshot=$3
          AND EXISTS (SELECT 1 FROM ltg_onedrive_connections WHERE league_id=$1 AND lease_id=$2 FOR UPDATE)
          RETURNING league_id)
          UPDATE ltg_onedrive_connections c SET etag=$5,synced_at=now()
          FROM archive WHERE c.league_id=archive.league_id AND c.lease_id=$2`,
        [leagueId,lease,archive.snapshot,next,metadata.eTag]);
        if (!updated.rowCount) throw new SyncError('League settings changed during sync. LTG will check again.');
      }
      await db.query(`UPDATE ltg_onedrive_connections SET status='connected',error=NULL,checked_at=now(),
        next_check_at=now()+interval '5 minutes',lease_id=NULL,lease_until=NULL
        WHERE league_id=$1 AND lease_id=$2`,[leagueId,lease]);
      return changed;
    } catch (error) {
      await db.query(`UPDATE ltg_onedrive_connections SET status=$3,error=$4,checked_at=now(),
        next_check_at=now()+interval '5 minutes',lease_id=NULL,lease_until=NULL
        WHERE league_id=$1 AND lease_id=$2`,[leagueId,lease,error.reconnect?'reconnect':'retry',
        error instanceof SyncError ? error.message : 'The workbook could not be refreshed.']);
      return false;
    }
  }

  return {applies,begin,complete,status,refresh};
}
