import { deliverCampaign } from './campaign';
import { Job, Worker } from 'bullmq';
import { resend, resendConfigured } from '../shared/services/email/email.transporter';
import { prisma } from '../shared/database/prisma';
import { bullmqConnection } from '../queues/redis.connection';
import type { EmailJobData } from '../queues/email.queue';
import type { BroadcastJobData } from '../queues/broadcast.queue';

// BullMQ blocks on the queue marker; a new job wakes it immediately.
// Limit idle round trips without slowing the default stalled-job checks.
const workerOptions = { connection: bullmqConnection, drainDelay: 60 };

const emailWorker = new Worker<EmailJobData>(
  'email',
  async (job: Job<EmailJobData>) => {
    if (!resendConfigured) {
      throw new Error('Mail provider unavailable');
    }

    try {
      const { error } = await resend.emails.send({
        from: job.data.from || process.env.EMAIL_FROM || 'onboarding@resend.dev',
        to: [job.data.to],
        subject: job.data.subject,
        html: job.data.html,
      });

      if (error) {
        throw error;
      }
    } catch (error: unknown) {
      console.error('[EmailService] Resend delivery failed.');
      throw error;
    }
  },
  { ...workerOptions, concurrency: 10 },
);

const broadcastWorker = new Worker<BroadcastJobData>(
  'broadcast',
  deliverCampaign,
  { ...workerOptions, concurrency: 1 },
);

for (const worker of [emailWorker, broadcastWorker]) {
  worker.on('active', job => {
    console.info(JSON.stringify({ event: 'queue', queue: worker.name, ageMs: Date.now() - job.timestamp, attempt: job.attemptsMade + 1 }));
  });
  worker.on('error', () => console.warn('Worker connection unavailable'));
  worker.on('failed', (job) => {
    console.error(`Queue job failed: ${job?.name ?? 'unknown'}`);
  });
}

const shutdown = async () => {
  await Promise.all([emailWorker.close(), broadcastWorker.close()]);
  await prisma.$disconnect();
};

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);