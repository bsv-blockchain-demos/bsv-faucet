import { prisma } from '@/lib/prisma';
import { NextResponse } from 'next/server';

const WINDOW_MS = 24 * 60 * 60 * 1000;

// Reports how much of the rolling 24-hour limit a user has left. There is no
// cooldown between requests: a user can claim as often as they like until the
// limit is used up, and the send route is what enforces it.
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const userId = searchParams.get('userId');

  if (!userId) {
    return NextResponse.json({ error: 'userId is required' }, { status: 400 });
  }

  const dailyLimit = parseInt(
    process.env.NEXT_PUBLIC_MAX_DAILY_WITHDRAWAL || '1000000'
  );

  try {
    const withdrawals = await prisma.transaction.findMany({
      where: {
        userId,
        txType: 'withdraw',
        date: { gte: new Date(Date.now() - WINDOW_MS) }
      },
      orderBy: { date: 'asc' },
      select: { date: true, amount: true }
    });

    const totalWithdrawn = withdrawals.reduce(
      (sum, tx) => sum + Number(tx.amount),
      0
    );
    const remainingAllowance = Math.max(0, dailyLimit - totalWithdrawn);
    const limitExceeded = remainingAllowance <= 0;

    // Only a user who has used up the limit has to wait, and they wait for
    // the oldest withdrawal to leave the window, because that is when some
    // allowance comes back. Counting from the latest one would overstate it.
    const remainingTime =
      limitExceeded && withdrawals.length > 0
        ? Math.max(0, WINDOW_MS - (Date.now() - withdrawals[0].date.getTime()))
        : 0;

    return NextResponse.json({
      remainingTime,
      // A string, as it was when this was a BigInt sum.
      totalAmountWithdrawn: totalWithdrawn.toString(),
      remainingAllowance,
      limitExceeded,
      message: limitExceeded
        ? `You have reached your daily withdrawal limit of ${dailyLimit.toLocaleString('en-US')} satoshis`
        : 'You can make a withdrawal now'
    });
  } catch (error) {
    console.error('Error fetching remaining time:', error);
    return NextResponse.json(
      { error: 'Error fetching remaining time' },
      { status: 500 }
    );
  }
}
