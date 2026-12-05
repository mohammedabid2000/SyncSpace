import { describe, it, expect, beforeEach, vi } from 'vitest';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';
import { ForbiddenException } from '@nestjs/common';

describe('UsersController', () => {
  let controller: UsersController;
  let service: UsersService;

  const mockService = {
    createUser: vi.fn(),
    findAllUsers: vi.fn(),
    findUserById: vi.fn(),
    updateUser: vi.fn(),
    removeAllUsers: vi.fn(),
    removeUserById: vi.fn(),
  };

  const sampleUser = {
    id: '11111111-1111-4111-8111-111111111111',
    username: 'testuser',
    email: 'test@example.com',
  };

  const self = {
    sub: '11111111-1111-4111-8111-111111111111',
    username: 'testuser',
    email: 'test@example.com',
    globalRole: 'USER',
  };
  const other = { ...self, sub: '22222222-2222-4222-8222-222222222222', username: 'other' };
  const admin = { ...self, sub: '33333333-3333-4333-8333-333333333333', globalRole: 'ADMIN' };

  beforeEach(() => {
    vi.clearAllMocks();
    service = mockService as unknown as UsersService;
    controller = new UsersController(service);
  });

  it('delegates create to UsersService', async () => {
    mockService.createUser.mockResolvedValue(sampleUser);
    const dto = { username: 'testuser', email: 'test@example.com' };

    const result = await controller.create(admin, dto);
    expect(mockService.createUser).toHaveBeenCalledWith(dto);
    expect(result).toEqual(sampleUser);
  });

  it('delegates findAll to UsersService', async () => {
    mockService.findAllUsers.mockResolvedValue([sampleUser]);

    const result = await controller.findAll();
    expect(mockService.findAllUsers).toHaveBeenCalled();
    expect(result).toEqual([sampleUser]);
  });

  it('delegates findOne to UsersService', async () => {
    mockService.findUserById.mockResolvedValue(sampleUser);

    const result = await controller.findOne(sampleUser.id);
    expect(mockService.findUserById).toHaveBeenCalledWith(sampleUser.id);
    expect(result).toEqual(sampleUser);
  });

  it('delegates update to UsersService', async () => {
    const updated = { ...sampleUser, displayName: 'New Name' };
    mockService.updateUser.mockResolvedValue(updated);

    const result = await controller.update(self, sampleUser.id, { displayName: 'New Name' });
    expect(mockService.updateUser).toHaveBeenCalledWith(sampleUser.id, { displayName: 'New Name' });
    expect(result).toEqual(updated);
  });

  it('delegates removeAll to UsersService', async () => {
    mockService.removeAllUsers.mockResolvedValue({ count: 1 });

    const result = await controller.removeAll(admin);
    expect(mockService.removeAllUsers).toHaveBeenCalled();
    expect(result).toEqual({ count: 1 });
  });

  it('delegates removeOne to UsersService', async () => {
    mockService.removeUserById.mockResolvedValue(sampleUser);

    const result = await controller.removeOne(self, sampleUser.id);
    expect(mockService.removeUserById).toHaveBeenCalledWith(sampleUser.id);
    expect(result).toEqual(sampleUser);
  });

  it('forbids non-admins from creating users', async () => {
    await expect(
      controller.create(self, { username: 'x', email: 'x@example.com' }),
    ).rejects.toThrow(ForbiddenException);
    expect(mockService.createUser).not.toHaveBeenCalled();
  });

  it('forbids updating another user', async () => {
    await expect(
      controller.update(other, sampleUser.id, { displayName: 'Hacked' }),
    ).rejects.toThrow(ForbiddenException);
    expect(mockService.updateUser).not.toHaveBeenCalled();
  });

  it('lets an admin update another user', async () => {
    mockService.updateUser.mockResolvedValue(sampleUser);
    await controller.update(admin, sampleUser.id, { displayName: 'Fixed' });
    expect(mockService.updateUser).toHaveBeenCalled();
  });

  it('forbids non-admins from deleting all users', async () => {
    await expect(controller.removeAll(self)).rejects.toThrow(ForbiddenException);
    expect(mockService.removeAllUsers).not.toHaveBeenCalled();
  });

  it('forbids deleting another user', async () => {
    await expect(controller.removeOne(other, sampleUser.id)).rejects.toThrow(ForbiddenException);
    expect(mockService.removeUserById).not.toHaveBeenCalled();
  });
});
