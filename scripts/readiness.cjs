const assert = require('node:assert/strict')
const {once} = require('node:events')
assert.equal(process.env.NODE_ENV,'test')
assert.equal(process.env.DATABASE_URL,'mongodb://127.0.0.1:27017/gaza_auth_test?replicaSet=rs0')
assert.match(process.env.REDIS_URL,/^redis:\/\/127\.0\.0\.1:\d+$/)
const {app} = require('../dist/app')
const {prisma} = require('../dist/shared/database/prisma')
const {redisClient} = require('../dist/config/redis.config')
async function run(){
  if(process.env.REDIS_URL.endsWith(':6379')&&!redisClient.isReady)await once(redisClient,'ready')
  const server=app.listen(0,'127.0.0.1')
  await once(server,'listening')
  const check=async(path,status)=>{
    const res=await fetch('http://127.0.0.1:'+server.address().port+path)
    assert.equal(res.status,status)
    assert.equal(res.headers.get('Cache-Control'),'no-store')
    assert.ok(res.headers.get('X-Request-Id'))
    if (path === '/ready') {
      const timing = res.headers.get('Server-Timing')
      assert.match(timing, /^mongo;dur=\d+\.\d;desc="(initial|repeat) probe"$/)
      console.log('PASS readiness', status, timing)
    }
    return res.json()
  }
  assert.equal((await check('/ready',200)).redis,redisClient.isReady)
  assert.equal((await check('/ready',200)).mongo,true)
  prisma.$runCommandRaw=()=>new Promise(()=>{})
  assert.equal((await check('/ready',503)).mongo,false)
  assert.equal((await check('/health',200)).success,true)
  console.log('PASS health, readiness and database timeout')
}
run().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
