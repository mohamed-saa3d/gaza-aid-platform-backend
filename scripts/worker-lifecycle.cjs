// Only an empty disposable loopback database and Redis. No outbound requests.
const assert = require('node:assert/strict')
const { fork } = require('node:child_process')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
const { Queue, QueueEvents } = require('bullmq')
const { MongoClient } = require('mongodb')
const { setTimeout: delay } = require('node:timers/promises')
assert.equal(process.env.NODE_ENV, 'test')
assert.equal(process.env.DATABASE_URL, 'mongodb://127.0.0.1:27017/gaza_auth_test?replicaSet=rs0')
assert.equal(process.env.REDIS_URL, 'redis://127.0.0.1:6379')

if (process.send) {
  // Exercise the built production worker and Redis checkpoint in a separate process.
  global.fetch = async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails')
    assert.ok(JSON.parse(init.body).to[0].endsWith('@example.test'))
    process.send('intercepted')
    return Response.json({ id: randomUUID() })
  }
  require('../dist/workers/index.js')
} else {
  run().catch(error => { console.error(error.name, error.code); process.exitCode = 1 })
}

async function run() {
  const connection = { host: '127.0.0.1', port: 6379 }
  const db = new MongoClient(process.env.DATABASE_URL)
  const queue = new Queue('broadcast', { connection })
  const events = new QueueEvents('broadcast', { connection })
  let child
  const stop = async () => {
    if (!child || child.exitCode !== null || child.signalCode) return
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    const timer = setTimeout(() => child.kill('SIGKILL'), 8000)
    const [code] = await exited
    clearTimeout(timer)
    assert.equal(code, 0)
  }
  try {
    await events.waitUntilReady()
    const redis = await queue.client
    for (const name of ['broadcast', 'email']) {
      for (const state of ['wait', 'active', 'delayed', 'prioritized', 'paused']) {
        assert.equal(await redis.exists('bull:' + name + ':' + state), 0)
      }
    }
    assert.equal(await queue.getWorkersCount(), 0)
    assert.equal(await db.db().collection('Subscriber').countDocuments(), 0)
    await db.db().collection('Subscriber').insertOne({
      email: randomUUID() + '@example.test', isActive: true, createdAt: new Date(0), updatedAt: new Date(),
    })
    for (let round = 1; round <= 2; round++) {
      const job = await queue.add('campaign-v2', { subject: 'Fixture', message: 'Local check' }, { jobId: randomUUID() })
      assert.equal(await job.getState(), 'waiting')
      let sent = 0
      child = fork(__filename, [], { env: { ...process.env, RESEND_API_KEY: 'isolated-test' } })
      child.on('message', m => { if (m === 'intercepted') sent++ })
      await job.waitUntilFinished(events, 20000)
      assert.equal(sent, 1)
      assert.equal(await queue.getWorkersCount(), 1)
      assert.equal((await queue.getJob(job.id)).progress.length, 24)
      await stop()
      for (let retry=0; retry<20 && await queue.getWorkersCount(); retry++) await delay(50)
      assert.equal(await queue.getWorkersCount(), 0)
      console.log('PASS worker boot, queued delivery, checkpoint and graceful exit', round)
    }
  } finally {
    await stop()
    await Promise.all([events.close(), queue.close(), db.close()])
  }
}
