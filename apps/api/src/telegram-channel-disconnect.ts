type BotApi = <T>(method: string, body: Record<string, unknown>) => Promise<T>;
const leaseMs = 120_000;

// A durable pending marker prevents reconnecting while a leave request is in flight.
export async function finishChannelLeave(channelId: string, api: BotApi, db: any, now = new Date()) {
  const channel = await db.telegramChannel.findUnique({ where: { id: channelId } });
  if (!channel || channel.status !== 'DISCONNECTED' || !channel.leaveChatRequestedAt || channel.leaveChatConfirmedAt) return channel;
  const claim = await db.telegramChannel.updateMany({
    where: { id: channelId, status: 'DISCONNECTED', leaveChatRequestedAt: channel.leaveChatRequestedAt, leaveChatConfirmedAt: null,
      OR: [{ leaveChatLeaseUntil: null }, { leaveChatLeaseUntil: { lte: now } }] },
    data: { leaveChatLeaseUntil: new Date(now.getTime() + leaseMs) },
  });
  if (claim.count !== 1) return db.telegramChannel.findUnique({ where: { id: channelId } });
  let confirmed = false;
  try {
    confirmed = await api<boolean>('leaveChat', { chat_id: channel.telegramChatId }) === true;
  } catch (error) {
    // Telegram explicitly reports the bot is no longer a member after an ambiguous leave.
    const message = error instanceof Error ? error.message : '';
    confirmed = /\bbot is not a member of (?:the )?(?:channel|chat)(?: chat)?\b/i.test(message);
    // A timeout may have occurred after Telegram applied the request. Confirm membership before retrying.
    if (!confirmed) try {
      const bot = await api<{ id: number }>('getMe', {});
      const member = await api<{ status: string }>('getChatMember', { chat_id: channel.telegramChatId, user_id: bot.id });
      confirmed = member.status === 'left' || member.status === 'kicked';
    } catch { /* Unknown remains pending and is retried by the worker. */ }
  }
  if (confirmed) {
    await db.telegramChannel.updateMany({ where: { id: channelId, status: 'DISCONNECTED', leaveChatRequestedAt: channel.leaveChatRequestedAt, leaveChatConfirmedAt: null },
      data: { leaveChatConfirmedAt: new Date(), leaveChatLeaseUntil: null } });
  }
  // Retain the lease on failure to bound retry frequency across API instances.
  return db.telegramChannel.findUnique({ where: { id: channelId } });
}

export async function requestChannelDisconnect(creatorId: string, api: BotApi, db: any) {
  const channel = await db.$transaction(async (tx: any) => {
    await tx.$queryRaw`SELECT "id" FROM "Creator" WHERE "id" = ${creatorId} FOR UPDATE`;
    const current = await tx.telegramChannel.findUnique({ where: { creatorId } });
    if (!current) return null;
    if (current.status === 'DISCONNECTED' && (current.leaveChatRequestedAt || current.leaveChatConfirmedAt)) return current;
    const now = new Date();
    return tx.telegramChannel.update({ where: { id: current.id }, data: { status: 'DISCONNECTED', disconnectedAt: now,
      leaveChatRequestedAt: now, leaveChatConfirmedAt: null, leaveChatLeaseUntil: null, lastError: null } });
  });
  return channel ? finishChannelLeave(channel.id, api, db) : null;
}

export async function retryPendingChannelLeaves(api: BotApi, db: any) {
  const now = new Date();
  const channels = await db.telegramChannel.findMany({ where: { status: 'DISCONNECTED', leaveChatRequestedAt: { not: null }, leaveChatConfirmedAt: null,
    OR: [{ leaveChatLeaseUntil: null }, { leaveChatLeaseUntil: { lte: now } }] }, select: { id: true }, take: 20 });
  for (const channel of channels) await finishChannelLeave(channel.id, api, db);
}
