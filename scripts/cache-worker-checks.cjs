const assert = require('node:assert/strict')
const {once}=require('node:events')
const {randomUUID}=require('node:crypto')
assert.equal(process.env.NODE_ENV,'test')
assert.equal(process.env.DATABASE_URL,'mongodb://127.0.0.1:27017/gaza_auth_test?replicaSet=rs0')
assert.match(process.env.REDIS_URL,/^redis:\/\/127\.0\.0\.1:\d+$/)
process.env.RESEND_API_KEY='isolated-test'
const { app }=require('../dist/app')
const { redisClient:r }=require('../dist/config/redis.config')
const { prisma:db }=require('../dist/shared/database/prisma')
const { startSession }=require('../dist/modules/auth/sessions')
const { cacheMetrics }=require('../dist/shared/middlewares/cache.middleware')
const { subscribersService:service }=require('../dist/modules/subscribers/subscribers.service')
const { deliverCampaign }=require('../dist/workers/campaign')
async function main(){
  const offline=process.argv.includes('--offline')
  if (!offline && !r.isReady) await once(r,'ready')
  const admin=await db.admin.create({data:{email:randomUUID()+'@example.test',passwordHash:'disabled',name:'Fixture'}})
  const {accessToken}=await startSession(admin)
  const server=app.listen(0,'127.0.0.1')
  await once(server,'listening')
  const base='http://127.0.0.1:'+server.address().port+'/api/v1'
  const get=async (locale='ar')=>{
    const res=await fetch(base+'/categories',{headers:{'X-Locale':locale}})
    assert.equal(res.status,200)
    return (await res.json()).data
  }
  const category={nameEn:randomUUID(),nameAr:'تصنيف'+randomUUID()}
  const before=await get()
  await get()
  const post=await fetch(base+'/categories',{method:'POST',headers:{authorization:'Bearer '+accessToken,'Content-Type':'application/json'},body:JSON.stringify(category)})
  assert.equal(post.status,201)
  const ar=await get()
  assert.equal(ar.length,before.length+1)
  const en=await get('en')
  assert.ok(ar.some(c=>c.name===category.nameAr))
  assert.ok(en.some(c=>c.name===category.nameEn))
  const input={subject:'Test',message:'Test'}
  console.log('CACHE',cacheMetrics)
  if(offline){
    assert.ok(cacheMetrics.bypass>=4)
    await assert.rejects(service.broadcastMessage(input),{statusCode:503})
    return
  }
  assert.ok(cacheMetrics.hits>=1)
  const { categoriesService }=require('../dist/modules/categories/categories.service')
  const original=categoriesService.getCategories
  let calls=0
  categoriesService.getCategories=async (...args)=>{
    calls++
    await new Promise(resolve=>setTimeout(resolve,100))
    return original.apply(categoriesService,args)
  }
  const burst=await Promise.all(Array.from({length:10},()=>fetch(base+'/categories?page=1').then(r=>r.json())))
  assert.ok(burst.every(body=>body.success))
  assert.equal(calls,1)
  console.log('PASS ten cold requests, one list query')
  const {broadcastQueue:q}=require('../dist/queues/broadcast.queue')
  const {Worker,QueueEvents}=require('bullmq')
  const {bullmqConnection:connection}=require('../dist/queues/redis.connection')
  const events=new QueueEvents('broadcast',{connection})
  await events.waitUntilReady()
  for(const isActive of [true,true,false]) await db.subscriber.create({data:{email:randomUUID()+'@example.test',isActive}})
  const key=randomUUID()
  const jobs=await Promise.all([service.broadcastMessage(input,key),service.broadcastMessage(input,key)])
  assert.equal(jobs[0].jobId,jobs[1].jobId)
  await assert.rejects(service.broadcastMessage({...input,message:'changed'},key),{statusCode:409})
  const keys=[]
  global.fetch=async (url,opts)=>{
    assert.equal(url,'https://api.resend.com/emails')
    keys.push(opts.headers['Idempotency-Key'])
    if(keys.length===2)throw Error('lost acknowledgement')
    return Response.json({id:randomUUID()})
  }
  const job=await q.getJob(jobs[0].jobId)
  const done=job.waitUntilFinished(events,15000)
  const worker=new Worker('broadcast',deliverCampaign,{connection})
  await done
  assert.equal(keys.length,3)
  assert.equal(new Set(keys).size,2)
  assert.equal(keys[1],keys[2])
  await worker.close()
}
main().then(()=>{console.log('PASS');process.exit(0)}).catch(e=>{console.error(e);process.exit(1)})
