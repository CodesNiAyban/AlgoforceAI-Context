import prisma from "@/lib/db/prisma";
import type { Prisma } from "@prisma/client";

const DAYS_30 = 1000 * 60 * 60 * 24 * 30;

export async function computeUserStats(clerkId: string) {
  const now = new Date();
  const since = new Date(now.getTime() - DAYS_30);

  const [totalConversations, lastConversation] = await Promise.all([
    prisma.conversation.count({ where: { userId: clerkId } }),
    prisma.conversation.findFirst({
      where: { userId: clerkId },
      orderBy: { updatedAt: "desc" },
      select: { updatedAt: true },
    }),
  ]);

  const [
    totalMessages,
    totalUserMessages,
    totalAssistantMsgs,
    messagesLast30d,
    lastMessage,
  ] = await Promise.all([
    prisma.message.count({
      where: { conversation: { is: { userId: clerkId } } },
    }),
    prisma.message.count({
      where: { conversation: { is: { userId: clerkId } }, role: "user" },
    }),
    prisma.message.count({
      where: { conversation: { is: { userId: clerkId } }, role: "assistant" },
    }),
    prisma.message.count({
      where: {
        conversation: { is: { userId: clerkId } },
        timestamp: { gte: since },
      },
    }),
    prisma.message.findFirst({
      where: { conversation: { is: { userId: clerkId } } },
      orderBy: { timestamp: "desc" },
      select: { timestamp: true },
    }),
  ]);

  const orderWhere: Prisma.TradingOrderWhereInput = {
    OR: [{ userId: clerkId }, { Account: { userId: clerkId } }],
  };

  const [
    totalOrders,
    totalOrdersSuccess,
    totalOrdersFailed,
    ordersLast30d,
    lastOrder,
  ] = await Promise.all([
    prisma.tradingOrder.count({ where: orderWhere }),
    prisma.tradingOrder.count({ where: { ...orderWhere, status: "Success" } }),
    prisma.tradingOrder.count({ where: { ...orderWhere, status: "Failed" } }),
    prisma.tradingOrder.count({
      where: { ...orderWhere, createdAt: { gte: since } },
    }),
    prisma.tradingOrder.findFirst({
      where: orderWhere,
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
  ]);

  const lastConversationAt = lastConversation?.updatedAt ?? null;
  const lastMessageAt = lastMessage?.timestamp ?? null;
  const lastOrderAt = lastOrder?.createdAt ?? null;

  const lastActiveAt =
    [lastConversationAt, lastMessageAt, lastOrderAt]
      .filter((d): d is Date => d instanceof Date)
      .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;

  return {
    totalConversations,
    totalMessages,
    totalUserMessages,
    totalAssistantMsgs,
    totalOrders,
    totalOrdersSuccess,
    totalOrdersFailed,
    messagesLast30d,
    ordersLast30d,
    lastConversationAt,
    lastMessageAt,
    lastOrderAt,
    lastActiveAt,
  };
}
