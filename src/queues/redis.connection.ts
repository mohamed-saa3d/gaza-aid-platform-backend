const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');

export const bullmqConnection = {
  host: redisUrl.hostname,
  port: Number(redisUrl.port || 6379),
  ...(redisUrl.protocol === 'rediss:' ? { tls: { servername: redisUrl.hostname } } : {}),
  username: decodeURIComponent(redisUrl.username) || undefined,
  password: decodeURIComponent(redisUrl.password) || undefined,
  db: redisUrl.pathname.length > 1 ? Number(redisUrl.pathname.slice(1)) : undefined,
};
