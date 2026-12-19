import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import type pg from 'pg'
import {z} from 'zod'
import {transaction} from './database.js'

export const providerName=z.enum([
  'github',
  'elevenlabs',
  // Satu-satunya provider LLM: Muse AI, dengan SATU KEY PER PERAN
  // (api_key_muse_01..12) — tidak ada lagi key bersama 'muse' (dihapus).
  // Provider lama 'openrouter', 'anthropic', dan 'gemini' sudah dihapus
  // dari kode; ElevenLabs (TTS) dipertahankan karena bukan LLM.
  'api_key_muse_01',
  'api_key_muse_02',
  'api_key_muse_03',
  'api_key_muse_04',
  'api_key_muse_05',
  'api_key_muse_06',
  'api_key_muse_07',
  'api_key_muse_08',
  'api_key_muse_09',
  'api_key_muse_10',
  'api_key_muse_11',
  'api_key_muse_12',
])
type Provider=z.infer<typeof providerName>

function aad(actor:string,provider:Provider){
  return Buffer.from(`${actor}:${provider}`)
}
export function saveSecret(secret:string,key:Buffer,actor:string,provider:Provider){
  const nonce=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',key,nonce)
  cipher.setAAD(aad(actor,provider))
  const data=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()])
  return Buffer.concat([nonce,cipher.getAuthTag(),data]).toString('base64url')
}
export async function readProfileSecret(pool:pg.Pool,actor:string,provider:Provider,key?:string){
  if(!key)return undefined
  const {rows}=await transaction(pool,client=>client.query<{ciphertext:string}>(
    'select ciphertext from nexus.profile_credentials where user_id=$1 and provider=$2',[actor,provider]),actor)
  if(!rows[0])return undefined
  const bytes=Buffer.from(rows[0].ciphertext,'base64url')
  const decipher=createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),bytes.subarray(0,12))
  decipher.setAAD(aad(actor,provider))
  decipher.setAuthTag(bytes.subarray(12,28))
  return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8')
}
