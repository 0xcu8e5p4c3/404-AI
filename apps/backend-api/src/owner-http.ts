import type { FastifyReply, FastifyRequest } from 'fastify'
import type pg from 'pg'
import { z } from 'zod'
import { getActor } from './auth.js'
import { idempotent } from './core.js'
import { transaction } from './database.js'

const key = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/)
type Work<T> = (client: pg.PoolClient, actor: string) => Promise<T>

export function envelope(request: FastifyRequest, data: unknown) {
  return {success:true,data,meta:{request_id:request.id,timestamp:new Date().toISOString()},error:null}
}

export function ownerHttp(pool: pg.Pool, ownerId: string) {
  const actor = (request: FastifyRequest) => getActor(pool,request.headers.authorization,ownerId)
  return {
    actor,
    async read<T>(request: FastifyRequest, work: Work<T>) {
      const id = await actor(request)
      return envelope(request,await transaction(pool,client=>work(client,id),id))
    },
    async write<T>(request: FastifyRequest, reply: FastifyReply, operation: string,input: unknown,work: Work<T>, status=201) {
      const id = await actor(request)
      const token = key.parse(request.headers['idempotency-key'])
      const data = await transaction(pool,client => idempotent(client,id,operation,token,input,()=>work(client,id)),id)
      return reply.code(status).send(envelope(request,data))
    },
  }
}
