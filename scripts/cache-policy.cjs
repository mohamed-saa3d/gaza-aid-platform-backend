// Disposable loopback database, with a fresh Redis instance for each run.
const assert = require('node:assert/strict')
const {once} = require('node:events')
assert.equal(process.env.NODE_ENV, 'test')
assert.equal(process.env.DATABASE_URL,'mongodb://127.0.0.1:27017/gaza_auth_test?replicaSet=rs0')
assert.equal(process.env.REDIS_URL,'redis://127.0.0.1:6379')
const {app} = require('../dist/app')
const {redisClient} = require('../dist/config/redis.config')
async function test() {
  if (!redisClient.isReady) await once(redisClient,'ready')
  const server = app.listen(0,'127.0.0.1')
  await once(server,'listening')
  const get = (path, headers={}) => fetch('http://127.0.0.1:'+server.address().port+'/api/v1/'+path,{headers})
  const url = 'categories?limit=6&locale=ar'
  for(const expected of ['MISS','HIT']){
    const res = await get(url)
    assert.equal(res.status,200)
    assert.equal(res.headers.get('x-origin-cache'),expected)
    assert.equal(res.headers.get('vercel-cdn-cache-control'),'public, max-age=15')
    for(const header of ['set-cookie','ratelimit-remaining','x-request-id']) assert.equal(res.headers.get(header),null)
    assert.match(res.headers.get('vary'),/Origin/i)
    assert.ok(Array.isArray((await res.json()).data))
  }
  for(const [path,headers] of [[url,{cookie:'example=test'}],[url,{authorization:'test'}],
      ['categories?limit=6'],['categories?limit=101&locale=ar'],['categories?limit=6&locale=ar&search=a'],
      ['projects?limit=6&locale=ar'],['ratings/stats'],['settings']]){
    const res = await get(path,headers)
    assert.equal(res.headers.get('vercel-cdn-cache-control'),null)
    if(path==='ratings/stats') assert.match(res.headers.get('set-cookie'),/qazaVisitorId=/)
  }
  console.log('PASS origin MISS then HIT, public edge eligibility, cookie, authorization, search, validation, settings and rating isolation')
}
test().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
