import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The allowance route, with the database replaced. It reports how much of the
// rolling 24-hour limit a user has left and, once the limit is used up, how
// long until some of it frees up again.
const mocks = vi.hoisted(() => ({ findMany: vi.fn() }));

vi.mock('@/lib/prisma', () => ({
  prisma: { transaction: { findMany: mocks.findMany } }
}));

import { GET } from '@/app/api/users/remaining-time/route';

const DAILY_LIMIT = 1_000_000;
const HOUR = 60 * 60 * 1000;
const NOW = new Date('2026-12-09T12:00:00Z');

const get = (userId = 'user_1') =>
  GET(new Request(`http://localhost/api/users/remaining-time?userId=${userId}`));

const withdrawal = (amount: number, hoursAgo: number) => ({
  amount: BigInt(amount),
  date: new Date(NOW.getTime() - hoursAgo * HOUR)
});

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv('NEXT_PUBLIC_MAX_DAILY_WITHDRAWAL', String(DAILY_LIMIT));
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  mocks.findMany.mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('GET /api/users/remaining-time', () => {
  it('requires a userId', async () => {
    const res = await GET(new Request('http://localhost/api/users/remaining-time'));

    expect(res.status).toBe(400);
  });

  it('reports the full allowance and no wait for a user with no withdrawals', async () => {
    const body = await (await get()).json();

    expect(body).toMatchObject({
      totalAmountWithdrawn: '0',
      remainingAllowance: DAILY_LIMIT,
      limitExceeded: false,
      remainingTime: 0
    });
  });

  it('does not make a user wait after a small withdrawal', async () => {
    mocks.findMany.mockResolvedValue([withdrawal(100_000, 1)]);

    const body = await (await get()).json();

    expect(body).toMatchObject({
      totalAmountWithdrawn: '100000',
      remainingAllowance: DAILY_LIMIT - 100_000,
      limitExceeded: false,
      remainingTime: 0
    });
  });

  it('counts the wait from the oldest withdrawal once the limit is used up', async () => {
    // The oldest withdrawal is the first to leave the 24-hour window, so that
    // is when some allowance comes back, not 24 hours after the latest one.
    mocks.findMany.mockResolvedValue([
      withdrawal(400_000, 20),
      withdrawal(600_000, 1)
    ]);

    const body = await (await get()).json();

    expect(body).toMatchObject({
      totalAmountWithdrawn: '1000000',
      remainingAllowance: 0,
      limitExceeded: true,
      remainingTime: 4 * HOUR
    });
  });

  it("only counts the user's own withdrawals inside the window", async () => {
    await get('user_9');

    expect(mocks.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'user_9',
          txType: 'withdraw',
          date: { gte: new Date(NOW.getTime() - 24 * HOUR) }
        }
      })
    );
  });
});
