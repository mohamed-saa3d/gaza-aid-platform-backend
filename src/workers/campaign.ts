import { UnrecoverableError, type Job } from 'bullmq';
import { prisma } from '../shared/database/prisma';
import { env } from '../config/env';
import type { BroadcastJobData } from '../queues/broadcast.queue';

// Checkpoint acknowledged sends. The provider key also covers a crash between
// acceptance and the Redis checkpoint. Stop before its 24-hour window closes.
export async function deliverCampaign(job: Job<BroadcastJobData>) {
  if (job.name !== 'campaign-v2' || !job.id) throw new UnrecoverableError('Unsupported campaign');
  if (!env.RESEND_API_KEY) throw new Error('Mail provider unavailable');
  let cursor = typeof job.progress === 'string' ? job.progress : '';
  for (;;) {
    const recipient = await prisma.subscriber.findFirst({
      where: { isActive: true, createdAt: { lte: new Date(job.timestamp) }, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' }, select: { id: true, email: true },
    });
    if (!recipient) return;
    if (Date.now() - job.timestamp >= 23 * 3600000) throw new UnrecoverableError('Campaign expired');
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json',
        'Idempotency-Key': 'campaign/' + job.id + '/' + recipient.id,
      },
      body: JSON.stringify({ from: env.VERIFICATION_FROM, to: [recipient.email],
        subject: job.data.subject, text: job.data.message }),
    });
    if (!response.ok || !(await response.json() as {id?: string}).id) throw new Error('Campaign delivery failed');
    cursor = recipient.id;
    await job.updateProgress(cursor);
    await new Promise(resolve => setTimeout(resolve, 550));
  }
}
