import { prisma } from '../../shared/database/prisma';
import { AppError } from '../../shared/errors/app-error';
import type { RatingAggregate, RatingViewer, SubmitRatingInput } from './ratings.types';

// Mongo unique indexes on nullable fields need type filters so unrelated
// guest and account documents can coexist. Never drop duplicate legacy data.
let ready: Promise<void> | undefined;
export function ensureRatingIndexes() {
  ready ??= prisma.$runCommandRaw({
    createIndexes: 'PlatformRating',
    indexes: [
      { key: { userId: 1 }, unique: true, name: 'rating_user', partialFilterExpression: { userId: { $type: 'objectId' } } },
      { key: { guestKey: 1 }, unique: true, name: 'rating_guest', partialFilterExpression: { guestKey: { $type: 'string' } } },
    ],
  }).then(result => {
    if (result.ok !== 1 || result.writeConcernError) throw new Error();
  }).catch(() => {
    ready = undefined;
    throw new AppError('Rating identities require review', 503);
  });
  return ready;
}

export const ratingsService = {
  async submitRating(input: SubmitRatingInput, viewer: RatingViewer) {
    const { userId, guestKey } = viewer;
    if (!userId && !guestKey) throw new AppError('Missing rating identity', 400);
    await ensureRatingIndexes();
    const identity = userId ? { userId } : { guestKey: guestKey! };
    const data = { value: input.value, comment: input.comment?.trim() || null };
    const update = (id: string) => prisma.platformRating.update({ where: { id }, data });
    const existing = await prisma.platformRating.findFirst({ where: identity, select: { id: true } });
    if (existing) return { ...await update(existing.id), updated: true };
    try {
      const rating = await prisma.platformRating.create({
        data: userId ? { ...data, user: { connect: { id: userId } } } : { ...data, guestKey },
      });
      return { ...rating, updated: false };
    } catch (error) {
      if ((error as { code?: string }).code !== 'P2002') throw error;
      const winner = await prisma.platformRating.findFirstOrThrow({ where: identity, select: { id: true } });
      return { ...await update(winner.id), updated: true };
    }
  },

  /**
   * Real aggregate computed by MongoDB — never a hardcoded or estimated value.
   * `average` is rounded to one decimal so the UI can render "4.7 / 5"
   * consistently, and is 0 when there are no ratings yet.
   */
  async getAggregate(viewer: RatingViewer = {}): Promise<RatingAggregate> {
    const [aggregate, viewerRating] = await Promise.all([
      prisma.platformRating.aggregate({
        _avg: { value: true },
        _count: { id: true },
      }),
      viewer.userId
        ? prisma.platformRating.findFirst({ where: { userId: viewer.userId } })
        : viewer.guestKey
          ? prisma.platformRating.findFirst({ where: { guestKey: viewer.guestKey } })
          : Promise.resolve(null),
    ]);

    const rawAverage = aggregate._avg?.value ?? 0;

    return {
      average: rawAverage === 0 ? 0 : Number(rawAverage.toFixed(1)),
      totalRatings: aggregate._count.id,
      hasRated: viewerRating !== null,
      viewerRating: viewerRating?.value ?? null,
    };
  },

  /**
   * Internal review list. Deliberately returns only the score, comment and date:
   * no user id, no email, no admin fields, and no guest key — a guest key would
   * let a caller correlate visitors.
   */
  async getPlatformRatings(page: number, limit: number) {
    return prisma.platformRating.findMany({
      orderBy: { createdAt: 'desc' },
      skip: (Math.max(page, 1) - 1) * Math.max(limit, 1),
      take: Math.max(limit, 1),
      select: { id: true, value: true, comment: true, createdAt: true, updatedAt: true },
    });
  },

  /** @deprecated kept for the legacy stats route; prefer `getAggregate`. */
  async getPlatformStats() {
    const aggregate = await this.getAggregate();

    return {
      average: aggregate.average,
      totalRatings: aggregate.totalRatings,
    };
  },
};
