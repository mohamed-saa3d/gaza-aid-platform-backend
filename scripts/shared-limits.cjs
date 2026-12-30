// Start a fresh loopback Redis and run this script after build.
const assert = require('node:assert/strict')
const { fork } = require('node:child_process')
const { once } = require('node:events')
assert.equal(process.env.NODE_ENV, 'test')
assert.match(process.env.REDIS_URL, /^redis:\/\/127\.0\.0\.1:\d+$/)
async function worker(){
  const { redisClient } = require('../dist/config/redis.config')
  const { verificationLimiter } = require('../dist/shared/middlewares/rate-limiter.middleware')
  if (!process.argv.includes('--offline') && !redisClient.isReady) await once(redisClient,'ready')
  const app = require('express')()
  app.post('/check',verificationLimiter,(_,res)=>res.sendStatus(204))
  const server = app.listen(0,'127.0.0.1')
  await once(server,'listening')
  process.send(server.address().port)
  process.on('disconnect',()=>process.exit(0))
}
async function trial(offline){
  const children = [1,2].map(()=>fork(__filename,offline?['--offline']:[],{
    env: {...process.env,REDIS_URL:offline?'redis://127.0.0.1:1':process.env.REDIS_URL}
  }))
  try {
    const ports = await Promise.all(children.map(child=>once(child,'message').then(([port])=>port)))
    const statuses=[]
    for(let i=0;i<12;i++){
      const result=await fetch('http://127.0.0.1:'+ports[i%2]+'/check',{method:'POST'})
      statuses.push(result.status)
      await result.text()
    }
    const accepted=offline?10:5
    assert.deepEqual(statuses, Array.from({length:12},(_,i)=>i<accepted?204:429))
    console.log('PASS',offline?'per-process fallback':'shared quota',accepted)
  } finally { children.forEach(child=>child.kill()) }
}
if(process.send) worker()
else trial(false).then(()=>trial(true)).catch(error=>{console.error(error);process.exitCode=1})
