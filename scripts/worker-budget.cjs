// Run after npm run build. Requires redis-server on PATH. No external services.
const assert = require('node:assert/strict')
const { spawn, fork } = require('node:child_process')
const { once } = require('node:events')
const { randomInt } = require('node:crypto')
const { setTimeout: delay } = require('node:timers/promises')
const { Queue } = require('bullmq')
const Redis = require('ioredis')

if (process.send) {
  // Never deliver mail, including during retries.
  process.on('exit', () => console.log('worker peak RSS KiB', process.resourceUsage().maxRSS))
  let tries = 0
  global.fetch = async (url) => {
    assert.equal(url, 'https://api.resend.com/emails')
    if (++tries === 1) throw new Error('synthetic failure')
    return Response.json({ id: 'offline' })
  }
  require('../dist/workers/index.js')
} else {
  run().catch(error => { console.error(error); process.exitCode = 1 })
}

async function run() {
  const port = randomInt(30000, 55000)
  const host = '127.0.0.1'
  const server = spawn('redis-server', ['--bind', host, '--port', String(port),
    '--save', '', '--appendonly', 'no', '--dbfilename', 'unused-' + port + '.rdb'])
  let child, client, monitor, queue
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.once('exit', () => reject(new Error('Redis failed to start')))
      server.stdout.on('data', b => { if (b.toString().includes('Ready to accept connections')) resolve() })
    })
    client = new Redis({ host, port })
    monitor = await client.monitor()
    let counts = {}
    monitor.on('monitor', (_, args, source) => {
      if (!source.startsWith(host + ':')) return // exclude Lua subcommands
      const name = args[0].toUpperCase()
      counts[name] = (counts[name] || 0) + 1
    })
    child = fork(__filename, [], { env: {
      NODE_ENV: 'test', REDIS_URL: 'redis://' + host + ':' + port,
      DATABASE_URL: 'mongodb://127.0.0.1:1/unused', RESEND_API_KEY: 'offline',
      JWT_SECRET: 'test', JWT_REFRESH_SECRET: 'test', WEBHOOK_SIGNATURE_SECRET: 'test'
    } })
    for (let i = 0; i < 100 && !(counts.BZPOPMIN >= 2); i++) await delay(100)
    assert.ok(counts.BZPOPMIN >= 2, 'both workers must be waiting')
    console.log('startup', counts)
    counts = {}
    const start = Date.now()
    await delay(121000)
    const elapsed = Date.now() - start
    const total = Object.values(counts).reduce((a,b) => a+b, 0)
    console.log('idle', { elapsed, counts, total, projected30d: Math.round(total * 2592000000 / elapsed) })
    assert.ok(counts.BZPOPMIN >= 2 && counts.EVALSHA >= 2)
    assert.ok(total <= 18, 'idle budget exceeded for one worker pair')
    queue = new Queue('email', { connection: { host, port } })
    const job = await queue.add('probe', { to: 'test@example.test', subject: 'Test', html: 'Test' },
      { attempts: 2, backoff: { type: 'fixed', delay: 500 } })
    for (let i = 0; i < 80 && await job.getState() !== 'completed'; i++) await delay(100)
    const done = await queue.getJob(job.id)
    assert.equal(await done.getState(), 'completed')
    assert.equal(done.attemptsMade, 2)
    const latency = done.finishedOn - done.timestamp
    console.log('wake and retry ms', latency)
    assert.ok(latency >= 500 && latency < 8000)
    const exited = once(child, 'exit')
    child.kill('SIGTERM')
    const timeout = setTimeout(() => child.kill('SIGKILL'), 8000)
    const [code] = await exited
    clearTimeout(timeout)
    assert.equal(code, 0)
    console.log('clean shutdown')
  } finally {
    if (child && child.exitCode === null) child.kill('SIGKILL')
    if (queue) await queue.close()
    monitor?.disconnect()
    client?.disconnect()
    server.kill()
  }
}
