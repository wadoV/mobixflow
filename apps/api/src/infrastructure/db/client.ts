import Knex from 'knex'

export const db = Knex({
  client: 'pg',
  connection: process.env.DATABASE_URL,
  pool: {
    min: Number(process.env.DATABASE_POOL_MIN ?? 2),
    max: Number(process.env.DATABASE_POOL_MAX ?? 10),
  },
  acquireConnectionTimeout: 10_000,
})
