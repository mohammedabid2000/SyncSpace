import { describe, it, expect, beforeEach, vi } from 'vitest';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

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

  beforeEach(() => {
    vi.clearAllMocks();
    service = mockService as unknown as UsersService;
    controller = new UsersController(service);
  });

  it('delegates create to UsersService', async () => {
    mockService.createUser.mockResolvedValue(sampleUser);
    const dto = { username: 'testuser', email: 'test@example.com' };

    const result = await controller.create(dto);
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

    const result = await controller.update(sampleUser.id, { displayName: 'New Name' });
    expect(mockService.updateUser).toHaveBeenCalledWith(sampleUser.id, { displayName: 'New Name' });
    expect(result).toEqual(updated);
  });

  it('delegates removeAll to UsersService', async () => {
    mockService.removeAllUsers.mockResolvedValue({ count: 1 });

    const result = await controller.removeAll();
    expect(mockService.removeAllUsers).toHaveBeenCalled();
    expect(result).toEqual({ count: 1 });
  });

  it('delegates removeOne to UsersService', async () => {
    mockService.removeUserById.mockResolvedValue(sampleUser);

    const result = await controller.removeOne(sampleUser.id);
    expect(mockService.removeUserById).toHaveBeenCalledWith(sampleUser.id);
    expect(result).toEqual(sampleUser);
  });
});
