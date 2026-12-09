import { describe, beforeEach, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { DirectMessagesController } from './direct-messages.controller.js';
import { DirectMessagesService } from './direct-messages.service.js';
import { UserProfileSyncService } from '../common/auth/user-profile-sync.service.js';
import { AuthenticatedUser } from '../common/types/authenticated-user.type.js';

describe('DirectMessagesController', () => {
  let controller: DirectMessagesController;
  let service: {
    send: ReturnType<typeof vi.fn>;
    read: ReturnType<typeof vi.fn>;
    conversations: ReturnType<typeof vi.fn>;
  };

  const mockUser: AuthenticatedUser = {
    sub: '00000000-0000-0000-0000-000000000001',
    username: 'flex',
    email: 'flex@syncspace.local',
    globalRole: 'USER',
  };

  beforeEach(async () => {
    service = { send: vi.fn(), read: vi.fn(), conversations: vi.fn() };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [DirectMessagesController],
      providers: [
        { provide: DirectMessagesService, useValue: service },
        // AuthGuard's dependency; the guard itself is not exercised here.
        { provide: UserProfileSyncService, useValue: { sync: vi.fn() } },
      ],
    }).compile();
    controller = module.get(DirectMessagesController);
  });

  it('listConversations delegates with the caller id', async () => {
    service.conversations.mockResolvedValue([]);
    await expect(controller.listConversations(mockUser)).resolves.toEqual([]);
    expect(service.conversations).toHaveBeenCalledWith(mockUser.sub);
  });

  it('read delegates with the username and paging query', async () => {
    service.read.mockResolvedValue({ messages: [] });
    await controller.read(mockUser, 'bob', { limit: 20 });
    expect(service.read).toHaveBeenCalledWith(mockUser.sub, 'bob', { limit: 20 });
  });

  it('send delegates with the message content', async () => {
    service.send.mockResolvedValue({ id: 'm1' });
    await expect(controller.send(mockUser, 'bob', { content: 'hi' })).resolves.toEqual({ id: 'm1' });
    expect(service.send).toHaveBeenCalledWith(mockUser.sub, 'bob', 'hi');
  });
});
