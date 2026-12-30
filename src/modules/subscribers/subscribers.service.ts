import { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma';
import { isPrismaKnownRequestError } from '../../shared/utils/prisma-error';
import { createHash } from 'node:crypto';
import { AppError } from '../../shared/errors/app-error';
import { withRedisTimeout, isRedisReady } from '../../config/redis.config';
import type {
  BroadcastMessageInput,
  GetAllSubscribersInput,
  SubscribeInput,
} from './subscribers.types';

const subscriberSelect = {
  id: true,
  email: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SubscriberSelect;

const normalizeEmail = (email: string): string => email.trim().toLowerCase();

export const subscribersService = {
  async subscribe(input: SubscribeInput) {
    const email = normalizeEmail(input.email);
    const existingSubscriber = await prisma.subscriber.findUnique({
      where: { email },
      select: subscriberSelect,
    });

    if (existingSubscriber) {
      if (existingSubscriber.isActive) {
        return existingSubscriber;
      }

      return prisma.subscriber.update({
        where: { email },
        data: { isActive: true },
        select: subscriberSelect,
      });
    }

    try {
      return await prisma.subscriber.create({
        data: { email },
        select: subscriberSelect,
      });
    } catch (error) {
      if (isPrismaKnownRequestError(error, 'P2002')) {
        return prisma.subscriber.update({
          where: { email },
          data: { isActive: true },
          select: subscriberSelect,
        });
      }

      throw error;
    }
  },

  getSubscribersCount() {
    return prisma.subscriber.count({
      where: { isActive: true },
    });
  },

  async broadcastMessage(input: BroadcastMessageInput, key?: string) {
    if (key !== undefined && !/^[a-zA-Z0-9_-]{8,128}$/.test(key)) {
      throw new AppError('Invalid Idempotency-Key', 400);
    }
    if (!isRedisReady()) throw new AppError('Broadcast queue unavailable', 503);
    const payload = JSON.stringify([input.subject, input.message]);
    const jobId = createHash('sha256').update(key ? 'key/' + key : 'body/' + payload).digest('hex');
    const { broadcastQueue } = await import('../../queues/broadcast.queue.js');
    const job = await withRedisTimeout((async () => {
      await broadcastQueue.waitUntilReady();
      await broadcastQueue.add('campaign-v2', input, { jobId });
      return broadcastQueue.getJob(jobId);
    })()).catch(() => null);
    if (!job) throw new AppError('Broadcast queue unavailable', 503);
    if (job.data.subject !== input.subject || job.data.message !== input.message) {
      throw new AppError('Idempotency-Key already used for another message', 409);
    }

    return {
      jobId: job.id,
      status: 'queued' as const,
    };
  },

  async getAllSubscribers(input: GetAllSubscribersInput) {
    const skip = (input.page - 1) * input.limit;
    const where = {};

    const [subscribers, total] = await Promise.all([
      prisma.subscriber.findMany({
        where,
        select: subscriberSelect,
        orderBy: {
          createdAt: 'desc',
        },
        skip,
        take: input.limit,
      }),
      prisma.subscriber.count({ where }),
    ]);

    return {
      subscribers,
      meta: {
        page: input.page,
        limit: input.limit,
        total,
        totalPages: Math.ceil(total / input.limit),
      },
    };
  },
};
