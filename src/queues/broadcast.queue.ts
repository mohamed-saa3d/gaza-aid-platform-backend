import { Queue } from 'bullmq';
import { bullmqConnection } from './redis.connection';

export type BroadcastJobData = {
  subject: string;
  message: string;
};

export const broadcastQueue = new Queue<BroadcastJobData>('broadcast', {
  connection: { ...bullmqConnection, enableOfflineQueue: false, maxRetriesPerRequest: 1 },
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: 'exponential', delay: 2000 },
    removeOnComplete: { age: 86400 },
    removeOnFail: { age: 86400 },
  },
});
broadcastQueue.on('error', () => console.warn('Broadcast queue unavailable'));
