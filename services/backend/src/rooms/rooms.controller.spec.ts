import { Test, TestingModule } from '@nestjs/testing';
import { RoomsController } from './rooms.controller.js';
import { RoomsService } from './rooms.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { UserProfileSyncService } from '../common/auth/user-profile-sync.service.js';
import { RoomRole } from '@prisma/client';
import { describe, beforeEach, it, expect, vi } from 'vitest';
import { AuthenticatedUser } from '../common/types/authenticated-user.type.js';

describe('RoomsController', () => {
  let controller: RoomsController;
  let service: {
    create: ReturnType<typeof vi.fn>;
    findAll: ReturnType<typeof vi.fn>;
    adminOverview: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    remove: ReturnType<typeof vi.fn>;
    joinRoom: ReturnType<typeof vi.fn>;
    leaveRoom: ReturnType<typeof vi.fn>;
    updateMemberRole: ReturnType<typeof vi.fn>;
    kickMember: ReturnType<typeof vi.fn>;
    getRoomMessages: ReturnType<typeof vi.fn>;
  };

  const mockUser: AuthenticatedUser = {
    sub: '00000000-0000-0000-0000-000000000001',
    username: 'flex',
    email: 'flex@syncspace.local',
    globalRole: 'USER',
  };

  beforeEach(async () => {
    service = {
      create: vi.fn(),
      findAll: vi.fn(),
      adminOverview: vi.fn(),
      findOne: vi.fn(),
      update: vi.fn(),
      remove: vi.fn(),
      joinRoom: vi.fn(),
      leaveRoom: vi.fn(),
      updateMemberRole: vi.fn(),
      kickMember: vi.fn(),
      getRoomMessages: vi.fn(),
    };


    const module: TestingModule = await Test.createTestingModule({
      controllers: [RoomsController],
      providers: [
        {
          provide: RoomsService,
          useValue: service,
        },
        // AuthGuard's dependency; the guard itself is not exercised here.
        { provide: UserProfileSyncService, useValue: { sync: vi.fn() } },
        {
          provide: PrismaService,
          useValue: {
            room: { findUnique: vi.fn() },
          },
        },
      ],
    }).compile();

    controller = module.get<RoomsController>(RoomsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('create delegates to service.create with the caller', async () => {
    const dto = { name: 'Test Room', isPrivate: false };
    service.create.mockResolvedValue({ id: 'r1', ...dto });

    const res = await controller.create(mockUser, dto);
    expect(service.create).toHaveBeenCalledWith(mockUser, dto);
    expect(res).toEqual({ id: 'r1', ...dto });
  });

  it('findAll delegates to service.findAll with user.sub', async () => {
    service.findAll.mockResolvedValue([{ id: 'r1' }]);
    const res = await controller.findAll(mockUser);
    expect(service.findAll).toHaveBeenCalledWith(mockUser.sub);
    expect(res).toEqual([{ id: 'r1' }]);
  });

  it('findOne delegates to service.findOne', async () => {
    service.findOne.mockResolvedValue({ id: 'r1' });
    const res = await controller.findOne('r1');
    expect(service.findOne).toHaveBeenCalledWith('r1');
    expect(res).toEqual({ id: 'r1' });
  });

  it('only allows global admins to see the room overview', async () => {
    expect(() => controller.adminOverview(mockUser)).toThrow('Admin role required');
    expect(service.adminOverview).not.toHaveBeenCalled();

    const rooms = [{ id: 'r1', name: 'Test Room', isPrivate: true, onlineCount: 2 }];
    service.adminOverview.mockResolvedValue(rooms);
    await expect(controller.adminOverview({ ...mockUser, globalRole: 'ADMIN' })).resolves.toEqual(rooms);
  });

  it('update delegates to service.update', async () => {
    const dto = { name: 'Updated' };
    service.update.mockResolvedValue({ id: 'r1', name: 'Updated' });
    const res = await controller.update('r1', dto);
    expect(service.update).toHaveBeenCalledWith('r1', dto);
    expect(res.name).toBe('Updated');
  });

  it('remove delegates to service.remove', async () => {
    service.remove.mockResolvedValue({ id: 'r1' });
    const res = await controller.remove('r1');
    expect(service.remove).toHaveBeenCalledWith('r1');
    expect(res.id).toBe('r1');
  });

  it('allows global admins to delete a room without membership', async () => {
    await expect(controller.adminRemove('r1', mockUser)).rejects.toThrow('Admin role required');
    expect(service.remove).not.toHaveBeenCalled();

    await controller.adminRemove('r1', { ...mockUser, globalRole: 'ADMIN' });
    expect(service.remove).toHaveBeenCalledWith('r1');
  });

  it('join delegates to service.joinRoom', async () => {
    service.joinRoom.mockResolvedValue({ id: 'm1', role: RoomRole.MEMBER });
    const res = await controller.join('r1', mockUser);
    expect(service.joinRoom).toHaveBeenCalledWith('r1', mockUser);
    expect(res.role).toBe(RoomRole.MEMBER);
  });

  it('leave delegates to service.leaveRoom', async () => {
    service.leaveRoom.mockResolvedValue({ id: 'm1' });
    const res = await controller.leave('r1', mockUser);
    expect(service.leaveRoom).toHaveBeenCalledWith('r1', mockUser.sub, undefined);
    expect(res.id).toBe('m1');
  });

  it('passes the selected successor to leaveRoom', async () => {
    const successorId = '27d02625-8ba0-4eca-a9e6-f3bf310a4eb5';
    await controller.leave('r1', mockUser, successorId);
    expect(service.leaveRoom).toHaveBeenCalledWith('r1', mockUser.sub, successorId);
  });

  it('updateMemberRole delegates to service.updateMemberRole', async () => {
    service.updateMemberRole.mockResolvedValue({ id: 'm2', role: RoomRole.MODERATOR });
    const res = await controller.updateMemberRole('r1', 'u2', { role: RoomRole.MODERATOR }, mockUser);
    expect(service.updateMemberRole).toHaveBeenCalledWith('r1', 'u2', RoomRole.MODERATOR, mockUser.sub);
    expect(res.role).toBe(RoomRole.MODERATOR);
  });

  it('kickMember delegates to service.kickMember', async () => {
    service.kickMember.mockResolvedValue({ id: 'm2' });
    const res = await controller.kickMember('r1', 'u2', mockUser);
    expect(service.kickMember).toHaveBeenCalledWith('r1', 'u2', mockUser.sub);
    expect(res.id).toBe('m2');
  });

  it('getMessages delegates to service.getRoomMessages', async () => {
    const messages = [{ id: 'm1', text: 'Hi', author: 'Alice', sentAt: 12345 }];
    service.getRoomMessages.mockResolvedValue(messages);
    const res = await controller.getMessages('r1');
    expect(service.getRoomMessages).toHaveBeenCalledWith('r1');
    expect(res).toEqual(messages);
  });
});

