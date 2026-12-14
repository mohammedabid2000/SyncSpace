import { describe, beforeEach, it, expect, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { FriendsController } from './friends.controller.js';
import { FriendsService } from './friends.service.js';
import { UserProfileSyncService } from '../common/auth/user-profile-sync.service.js';
import { AuthenticatedUser } from '../common/types/authenticated-user.type.js';

describe('FriendsController', () => {
  let controller: FriendsController;
  let service: {
    sendRequest: ReturnType<typeof vi.fn>;
    getFriends: ReturnType<typeof vi.fn>;
    getRequests: ReturnType<typeof vi.fn>;
    acceptRequest: ReturnType<typeof vi.fn>;
    blockUser: ReturnType<typeof vi.fn>;
    removeFriendship: ReturnType<typeof vi.fn>;
    searchUsers: ReturnType<typeof vi.fn>;
  };

  const mockUser: AuthenticatedUser = {
    sub: '00000000-0000-0000-0000-000000000001',
    username: 'flex',
    email: 'flex@syncspace.local',
    globalRole: 'USER',
  };

  beforeEach(async () => {
    service = {
      sendRequest: vi.fn(),
      getFriends: vi.fn(),
      getRequests: vi.fn(),
      acceptRequest: vi.fn(),
      blockUser: vi.fn(),
      removeFriendship: vi.fn(),
      searchUsers: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      controllers: [FriendsController],
      providers: [
        {
          provide: FriendsService,
          useValue: service,
        },
        { provide: UserProfileSyncService, useValue: { sync: vi.fn() } },
      ],
    }).compile();

    controller = module.get<FriendsController>(FriendsController);
  });

  it('sendRequest delegates to service', async () => {
    const dto = { targetUsername: 'bob' };
    service.sendRequest.mockResolvedValue({ id: 'f1' });
    const res = await controller.sendRequest(mockUser, dto);
    expect(service.sendRequest).toHaveBeenCalledWith(mockUser.sub, dto);
    expect(res).toEqual({ id: 'f1' });
  });

  it('getFriends delegates to service', async () => {
    service.getFriends.mockResolvedValue([]);
    const res = await controller.getFriends(mockUser);
    expect(service.getFriends).toHaveBeenCalledWith(mockUser.sub);
    expect(res).toEqual([]);
  });

  it('getRequests delegates to service', async () => {
    service.getRequests.mockResolvedValue({ incoming: [], outgoing: [] });
    const res = await controller.getRequests(mockUser);
    expect(service.getRequests).toHaveBeenCalledWith(mockUser.sub);
    expect(res).toEqual({ incoming: [], outgoing: [] });
  });

  it('acceptRequest delegates to service', async () => {
    service.acceptRequest.mockResolvedValue({ id: 'f1', status: 'ACCEPTED' });
    const res = await controller.acceptRequest('f1', mockUser);
    expect(service.acceptRequest).toHaveBeenCalledWith('f1', mockUser.sub);
    expect(res.status).toBe('ACCEPTED');
  });

  it('blockUser delegates to service', async () => {
    service.blockUser.mockResolvedValue({ id: 'f1', status: 'BLOCKED' });
    const res = await controller.blockUser('f1', mockUser);
    expect(service.blockUser).toHaveBeenCalledWith('f1', mockUser.sub);
    expect(res.status).toBe('BLOCKED');
  });

  it('removeFriendship delegates to service', async () => {
    service.removeFriendship.mockResolvedValue({ id: 'f1' });
    const res = await controller.removeFriendship('f1', mockUser);
    expect(service.removeFriendship).toHaveBeenCalledWith('f1', mockUser.sub);
    expect(res).toEqual({ id: 'f1' });
  });

  it('searchUsers delegates to service', async () => {
    service.searchUsers.mockResolvedValue([{ id: 'u2', username: 'bob' }]);
    const res = await controller.searchUsers(mockUser, 'bo');
    expect(service.searchUsers).toHaveBeenCalledWith('bo', mockUser.sub);
    expect(res).toHaveLength(1);
  });

  it('searchUsers rejects a repeated or overlong query instead of crashing', async () => {
    await expect(controller.searchUsers(mockUser, ['a', 'b'])).rejects.toThrow(BadRequestException);
    await expect(controller.searchUsers(mockUser, 'x'.repeat(101))).rejects.toThrow(BadRequestException);
    expect(service.searchUsers).not.toHaveBeenCalled();
  });
});
