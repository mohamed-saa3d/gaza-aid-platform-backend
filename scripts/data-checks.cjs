// Build and push the schema into a fresh disposable rs0 before running.
const assert = require('node:assert/strict')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
assert.equal(process.env.NODE_ENV, 'test')
assert.equal(process.env.DATABASE_URL, 'mongodb://127.0.0.1:27017/gaza_auth_test?replicaSet=rs0')
assert.match(process.env.REDIS_URL, /^redis:\/\/127\.0\.0\.1:\d+$/)
const { app } = require('../dist/app')
const { prisma: db } = require('../dist/shared/database/prisma')
const { startSession } = require('../dist/modules/auth/sessions')
const { projectsService } = require('../dist/modules/projects/projects.service')
const { ratingsService } = require('../dist/modules/ratings/ratings.service')
const { cloudinaryService: cloud } = require('../dist/shared/services/cloudinary.service')
const { usersService } = require('../dist/modules/users/users.service')
async function main() {
  const server = app.listen(0,'127.0.0.1')
  await once(server,'listening')
  const base = 'http://127.0.0.1:'+server.address().port+'/api/v1'
  const request = async (path,status,options={}) => {
    const res = await fetch(base+path,options)
    assert.equal(res.status,status,path)
    return res.json()
  }
  await request('/news?limit=101',400)
  await request('/projects?page=1.2',400)
  await request('/auth/login',400,{method:'POST',body:'{',headers:{'Content-Type':'application/json'}})
  const title = {titleAr:'عربي',titleEn:'English'}
  const faq = await db.fAQ.create({data:{questionAr:'سؤال',questionEn:'question',answerAr:'نعم',answerEn:'yes',isActive:false}})
  const stream = await db.liveStream.create({data:{...title,youtubeUrl:'https://example.test',isActive:false}})
  for (const path of ['/faqs/'+faq.id,'/live-streams/'+stream.id]) {
    await request(path,404)
    await request(path,404)
  }
  const donor = await db.user.create({data:{name:'Test',email:randomUUID()+'@example.test',password:'disabled',isEmailVerified:true,avatarPublicId:'old'}})
  const {accessToken}=await startSession(donor)
  const headers={authorization:'Bearer '+accessToken}
  for(const viewer of [{userId:donor.id},{guestKey:randomUUID()}]){
    await Promise.all(Array.from({length:8},()=>ratingsService.submitRating({value:4},viewer)))
    assert.equal(await db.platformRating.count({where:viewer}),1)
  }
  assert.equal((await request('/ratings/stats',200,{headers})).data.viewerRating,4)
  const createdAt=new Date()
  createdAt.setUTCDate(1)
  createdAt.setUTCMonth(createdAt.getUTCMonth()-1)
  const before=await projectsService.getProjectHistory(2)
  const project=await db.project.create({data:{...title,descriptionAr:'وصف',descriptionEn:'description',targetAmount:10,createdAt}})
  await projectsService.updateProject({id:project.id,status:'COMPLETED'})
  const history=await projectsService.getProjectHistory(2)
  assert.equal(history[0].completed,before[0].completed)
  assert.equal(history[1].completed,before[1].completed+1)
  const detail=await projectsService.getProjectById(project.id)
  assert.ok(detail.completedAt)
  assert.equal((await projectsService.getProjects(1,100)).data.find(p=>p.id===project.id).completedAt.getTime(),detail.completedAt.getTime())
  const { donationsService }=require("../dist/modules/donations/donations.service")
  const projectPath="/projects/"+project.id
  assert.equal((await request(projectPath,200)).data.collectedAmount,0)
  const donation=await db.donation.create({data:{projectId:project.id,amount:1,currency:"USD"}})
  const event={donationId:donation.id,transactionId:randomUUID()}
  await donationsService.handlePaymentWebhook(event)
  await donationsService.handlePaymentWebhook(event)
  assert.equal((await request(projectPath,200)).data.collectedAmount,1)
  const removed=[]
  cloud.deleteImage=async id=>removed.push(id)
  const avatar=async (status,size=10)=>{
    const body=new FormData()
    body.set('avatar',new Blob([Buffer.alloc(size)],{type:'image/png'}),'test.png')
    await request('/users/me/avatar',status,{method:'PATCH',body,headers})
  }
  cloud.uploadImageStream=async()=>{throw Error('synthetic')}
  await avatar(413,4194305)
  await avatar(500)
  assert.deepEqual(removed,[])
  cloud.uploadImageStream=async()=>({public_id:'new',secure_url:'https://example.test/test.png'})
  const save=usersService.updateAvatar
  usersService.updateAvatar=async()=>{throw Error('synthetic')}
  await avatar(500)
  assert.deepEqual(removed,['new'])
  usersService.updateAvatar=save
  await avatar(200)
  assert.deepEqual(removed,['new','old'])
  const admin=await db.admin.create({data:{email:randomUUID()+'@example.test',name:'Admin',passwordHash:'disabled'}})
  const auth={authorization:'Bearer '+(await startSession(admin)).accessToken}
  const news=await db.news.create({data:{...title,imageUrl:'https://example.test/news',imgPublicId:'news-old',descriptionAr:'وصف',descriptionEn:'description'}})
  await db.project.update({where:{id:project.id},data:{imgPublicId:'projects-old'}})
  for(const [kind,id] of [['news',news.id],['projects',project.id]]){
    const path='/'+kind+'/'+id
    await request(path,400,{method:'PUT',headers:{...auth,'Content-Type':'application/json'},body:'{}'})
    const body=new FormData()
    body.set('image',new Blob([Buffer.alloc(10)],{type:'image/png'}),'test.png')
    cloud.uploadImageStream=async()=>({public_id:kind+'-new',secure_url:'https://example.test/'+kind+'-new'})
    await request(path,200,{method:'PUT',headers:auth,body})
    assert.ok(removed.includes(kind+'-old'))
    const row=(await request(path,200)).data
    assert.equal(row.imageUrl ?? row.imgUrl,'https://example.test/'+kind+'-new')
  }
  console.log('PASS data integrity, visibility, pagination, ratings, history and uploads')
}
main().then(()=>process.exit(0)).catch(e=>{console.error(e);process.exit(1)})
