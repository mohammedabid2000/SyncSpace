import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { DirectMessage, FriendshipStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { DirectMessagesGateway } from './direct-messages.gateway.js';

const DEFAULT_PAGE_SIZE = 50;

const userSummary = {
  id: true,
  username: true,
  displayName: true,
  avatar: true,
} satisfies Prisma.UserSelect;

type UserSummary = Prisma.UserGetPayload<{ select: typeof userSummary }>;

export interface DirectMessageView {
  id: string;
  senderId: string;
  recipientId: string;
  text: string;
  sentAt: number;
  readAt: number | null;
  mine: boolean;
}

/**
 * Pushed over the direct-message socket. `with` is always the other person
 * in the conversation, from the receiving user's point of view.
 */
export type DirectMessageEvent =
  | { kind: 'dm'; with: UserSummary; message: DirectMessageView }
  /** Messages were read: by the receiving user in another tab (`byMe`), or by `with`. */
  | { kind: 'dm-read'; with: string; ids: string[]; readAt: number; byMe: boolean };

export interface ConversationView {
  user: UserSummary;
  lastMessage: DirectMessageView;
  unread: number;
}

@Injectable()
export class DirectMessagesService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly gateway?: DirectMessagesGateway,
  ) {}

  /** Send a direct message. Only accepted friends can message each other. */
  async send(senderId: string, recipientUsername: string, content: string) {
    const text = content.trim();
    if (!text) {
      throw new BadRequestException('content must not be empty');
    }

    const recipient = await this.findUser(recipientUsername);
    if (recipient.id === senderId) {
      throw new BadRequestException('You cannot send a message to yourself');
    }

    const friendship = await this.prisma.friendship.findFirst({
      where: {
        OR: [
          { requesterId: senderId, addresseeId: recipient.id },
          { requesterId: recipient.id, addresseeId: senderId },
        ],
      },
    });
    if (friendship?.status !== FriendshipStatus.ACCEPTED) {
      throw new ForbiddenException('You can only message your friends');
    }

    const message = await this.prisma.directMessage.create({
      data: { senderId, recipientId: recipient.id, content: text },
    });

    if (this.gateway) {
      const sender = await this.prisma.user.findUnique({
        where: { id: senderId },
        select: userSummary,
      });
      if (sender) {
        this.emit(recipient.id, { kind: 'dm', with: sender, message: toView(message, recipient.id) });
      }
      // The sender's other tabs show it too.
      this.emit(senderId, { kind: 'dm', with: recipient, message: toView(message, senderId) });
    }
    return toView(message, senderId);
  }

  /**
   * Read the conversation with another user, oldest first, and mark the
   * messages they sent as read. `before` pages back through older history.
   */
  async read(
    userId: string,
    otherUsername: string,
    options: { before?: string; limit?: number } = {},
  ) {
    const other = await this.findUser(otherUsername);
    const between: Prisma.DirectMessageWhereInput = {
      OR: [
        { senderId: userId, recipientId: other.id },
        { senderId: other.id, recipientId: userId },
      ],
    };

    let olderThan: Prisma.DirectMessageWhereInput = {};
    if (options.before) {
      const anchor = await this.prisma.directMessage.findFirst({
        where: { id: options.before, ...between },
      });
      if (!anchor) {
        throw new NotFoundException('Message not found in this conversation');
      }
      olderThan = {
        OR: [
          { createdAt: { lt: anchor.createdAt } },
          { createdAt: anchor.createdAt, id: { lt: anchor.id } },
        ],
      };
    }

    const limit = options.limit ?? DEFAULT_PAGE_SIZE;
    // Newest first so `take` keeps the latest page; one extra row tells us
    // whether older messages remain.
    const rows = await this.prisma.directMessage.findMany({
      where: { AND: [between, olderThan] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit).reverse();

    const now = new Date();
    const unreadIds = page
      .filter((m) => m.recipientId === userId && m.readAt === null)
      .map((m) => m.id);
    if (unreadIds.length > 0) {
      await this.prisma.directMessage.updateMany({
        where: { id: { in: unreadIds }, readAt: null },
        data: { readAt: now },
      });
      if (this.gateway) {
        const reader = await this.prisma.user.findUnique({
          where: { id: userId },
          select: { username: true },
        });
        const receipt = { kind: 'dm-read' as const, ids: unreadIds, readAt: now.getTime() };
        // Their "Seen" updates, and the reader's other tabs clear the unread count.
        if (reader) this.emit(other.id, { ...receipt, with: reader.username, byMe: false });
        this.emit(userId, { ...receipt, with: other.username, byMe: true });
      }
    }

    return {
      user: other,
      hasMore,
      messages: page.map((m) =>
        toView(unreadIds.includes(m.id) ? { ...m, readAt: now } : m, userId),
      ),
    };
  }

  /** One entry per person the user has messaged with, most recent first. */
  async conversations(userId: string): Promise<ConversationView[]> {
    const latest = await this.prisma.$queryRaw<DirectMessage[]>`
      SELECT DISTINCT ON (partner_id)
        id, sender_id AS "senderId", recipient_id AS "recipientId",
        content, created_at AS "createdAt", read_at AS "readAt"
      FROM (
        SELECT *, CASE WHEN sender_id = ${userId} THEN recipient_id ELSE sender_id END AS partner_id
        FROM direct_messages
        WHERE sender_id = ${userId} OR recipient_id = ${userId}
      ) AS mine
      ORDER BY partner_id, created_at DESC, id DESC
    `;
    if (latest.length === 0) return [];

    const partnerId = (m: DirectMessage) =>
      m.senderId === userId ? m.recipientId : m.senderId;
    const partnerIds = latest.map(partnerId);

    const [users, unread] = await Promise.all([
      this.prisma.user.findMany({
        where: { id: { in: partnerIds } },
        select: userSummary,
      }),
      this.prisma.directMessage.groupBy({
        by: ['senderId'],
        where: { recipientId: userId, readAt: null, senderId: { in: partnerIds } },
        _count: { _all: true },
      }),
    ]);
    const usersById = new Map(users.map((u) => [u.id, u]));
    const unreadBySender = new Map(unread.map((u) => [u.senderId, u._count._all]));

    return latest
      .flatMap((m) => {
        const user = usersById.get(partnerId(m));
        return user
          ? [{ user, lastMessage: toView(m, userId), unread: unreadBySender.get(user.id) ?? 0 }]
          : [];
      })
      .sort((a, b) => b.lastMessage.sentAt - a.lastMessage.sentAt);
  }

  private emit(userId: string, event: DirectMessageEvent) {
    this.gateway?.notify(userId, event);
  }

  private async findUser(username: string) {
    const user = await this.prisma.user.findUnique({
      where: { username },
      select: userSummary,
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }
    return user;
  }
}

function toView(message: DirectMessage, viewerId: string): DirectMessageView {
  return {
    id: message.id,
    senderId: message.senderId,
    recipientId: message.recipientId,
    text: message.content,
    sentAt: new Date(message.createdAt).getTime(),
    readAt: message.readAt ? new Date(message.readAt).getTime() : null,
    mine: message.senderId === viewerId,
  };
}
