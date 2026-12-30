// Metadata and aggregate counts only. Run in an existing authorized environment.
// DATABASE_URL must name the intended database. Never print it or matching identities.
const { MongoClient } = require('mongodb')
const { isDeepStrictEqual } = require('node:util')

const required = [
  ['User', { email: 1 }, { unique: true }],
  ['RefreshSession', { tokenHash: 1 }, { unique: true }],
  ['RefreshSession', { userId: 1, revokedAt: 1 }],
  ['RefreshSession', { familyId: 1 }],
  ['AdminSession', { adminId: 1, revokedAt: 1 }],
  ['OtpChallenge', { expiresAt: 1 }, { name: 'otp_expiry', expireAfterSeconds: 0 }],
  ['Project', { createdAt: -1, _id: -1 }],
  ['News', { createdAt: -1, _id: -1 }],
  ['PlatformRating', { userId: 1 }, { name: 'rating_user', unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } }],
  ['PlatformRating', { guestKey: 1 }, { name: 'rating_guest', unique: true, partialFilterExpression: { guestKey: { $type: 'string' } } }],
]

async function audit(db) {
  const catalog = new Map()
  const checks = []
  for (const [name, key, options = {}] of required) {
    if (!catalog.has(name)) {
      const indexes = await db.collection(name).listIndexes({ maxTimeMS: 5000 }).toArray().catch(error => {
        if (error.code === 26) return []
        throw error
      })
      catalog.set(name, indexes)
    }
    const matched = catalog.get(name).some(index =>
      !index.hidden && !index.sparse &&
      isDeepStrictEqual(Object.entries(index.key), Object.entries(key)) &&
      Boolean(index.unique) === Boolean(options.unique) &&
      index.expireAfterSeconds === options.expireAfterSeconds &&
      (!options.name || options.name === index.name) &&
      isDeepStrictEqual(index.partialFilterExpression, options.partialFilterExpression))
    checks.push({ collection: name, key, matched })
  }
  const duplicateGroups = {}
  for (const [field, type] of [['userId', 'objectId'], ['guestKey', 'string']]) {
    const groups = await db.collection('PlatformRating').aggregate([
      { $match: { [field]: { $type: type } } },
      { $group: { _id: '$' + field, count: { $sum: 1 } } },
      { $match: { count: { $gt: 1 } } },
      { $count: 'groups' },
    ], { maxTimeMS: 5000, allowDiskUse: false }).toArray()
    duplicateGroups[field] = groups[0]?.groups ?? 0
  }
  return { checks, duplicateGroups, ok: checks.every(item => item.matched) && !Object.values(duplicateGroups).some(Boolean) }
}

async function main() {
  const url = process.env.DATABASE_URL
  if (!url || !/^mongodb(?:\+srv)?:\/\/[^/]+\/[^/?]+(?:\?|$)/.test(url)) throw new Error()
  const client = new MongoClient(url, { serverSelectionTimeoutMS: 5000, retryWrites: false })
  try {
    const report = await audit(client.db())
    console.log(JSON.stringify(report))
    if (!report.ok) process.exitCode = 1
  } finally {
    await client.close()
  }
}
if (require.main === module) main().catch(() => {
  console.error('Index review incomplete. Check database name, read and listIndexes access, connectivity and query budget.')
  process.exitCode = 2
})
module.exports = { audit }
