import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto'
import type pg from 'pg'
import {z} from 'zod'
import {transaction} from './database.js'

// Kredensial profil non-pekerja yang masih disimpan terenkripsi.
// API key pekerja TIDAK lagi per peran tetap (api_key_muse_01..12 dihapus):
// setiap pekerja bebas yang di-add Owner membawa API key-nya sendiri,
// disimpan terenkripsi di nexus.employees.api_key_ciphertext.
export const providerName=z.enum([
  'github',
  'elevenlabs',
])
type Provider=z.infer<typeof providerName>

// Enkripsi AES-256-GCM generik. AAD mengikat ciphertext ke pemiliknya:
// profil memakai `${actor}:${provider}`, pekerja memakai
// `${actor}:worker:${employee_id}` (lihat workerKeyAad).
export function encryptSecret(secret:string,keyHex:string,aadText:string){
  const nonce=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',Buffer.from(keyHex,'hex'),nonce)
  cipher.setAAD(Buffer.from(aadText))
  const data=Buffer.concat([cipher.update(secret,'utf8'),cipher.final()])
  return Buffer.concat([nonce,cipher.getAuthTag(),data]).toString('base64url')
}

export function decryptSecret(ciphertext:string,keyHex:string,aadText:string){
  const bytes=Buffer.from(ciphertext,'base64url')
  const decipher=createDecipheriv('aes-256-gcm',Buffer.from(keyHex,'hex'),bytes.subarray(0,12))
  decipher.setAAD(Buffer.from(aadText))
  decipher.setAuthTag(bytes.subarray(12,28))
  return Buffer.concat([decipher.update(bytes.subarray(28)),decipher.final()]).toString('utf8')
}

export function workerKeyAad(actor:string,employeeId:string){
  return `${actor}:worker:${employeeId}`
}

export function saveSecret(secret:string,key:Buffer,actor:string,provider:Provider){
  return encryptSecret(secret,key.toString('hex'),`${actor}:${provider}`)
}

export async function readProfileSecret(pool:pg.Pool,actor:string,provider:Provider,key?:string){
  if(!key)return undefined
  const {rows}=await transaction(pool,client=>client.query<{ciphertext:string}>(
    'select ciphertext from nexus.profile_credentials where user_id=$1 and provider=$2',[actor,provider]),actor)
  if(!rows[0])return undefined
  return decryptSecret(rows[0].ciphertext,key,`${actor}:${provider}`)
}
