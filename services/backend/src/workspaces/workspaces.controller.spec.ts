import { describe, it, expect, beforeEach, vi } from 'vitest';
import { WorkspacesController } from './workspaces.controller.js';
import { WorkspacesService } from './workspaces.service.js';
import type { AuthenticatedUser } from '../common/types/authenticated-user.type.js';

describe('WorkspacesController', () => {
  let controller: WorkspacesController;
  let service: WorkspacesService;

  const mockService = {
    create: vi.fn(),
    findAll: vi.fn(),
    findOne: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    getWorkspaceRooms: vi.fn(),
    createWorkspaceRoom: vi.fn(),
    getInvite: vi.fn(),
  };

  const mockUser: AuthenticatedUser = {
    sub: 'user-1',
    email: 'user1@example.com',
    username: 'user1',
    roles: [],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    service = mockService as unknown as WorkspacesService;
    controller = new WorkspacesController(service);
  });

  it('delegates create to WorkspacesService', async () => {
    mockService.create.mockResolvedValue({ id: 'ws-1', name: 'Work' });

    const result = await controller.create(mockUser, { name: 'Work' });
    expect(mockService.create).toHaveBeenCalledWith('user-1', { name: 'Work' });
    expect(result.id).toBe('ws-1');
  });

  it('delegates findAll to WorkspacesService', async () => {
    mockService.findAll.mockResolvedValue([{ id: 'ws-1' }]);

    const result = await controller.findAll(mockUser);
    expect(mockService.findAll).toHaveBeenCalledWith('user-1');
    expect(result).toHaveLength(1);
  });

  it('delegates findOne to WorkspacesService', async () => {
    mockService.findOne.mockResolvedValue({ id: 'ws-1', slug: 'team' });

    const result = await controller.findOne('team', mockUser);
    expect(mockService.findOne).toHaveBeenCalledWith('team', 'user-1');
    expect(result.id).toBe('ws-1');
  });

  it('delegates update to WorkspacesService', async () => {
    mockService.update.mockResolvedValue({ id: 'ws-1', name: 'New Name' });

    const result = await controller.update('ws-1', mockUser, { name: 'New Name' });
    expect(mockService.update).toHaveBeenCalledWith('ws-1', 'user-1', { name: 'New Name' });
    expect(result.name).toBe('New Name');
  });

  it('delegates remove to WorkspacesService', async () => {
    mockService.remove.mockResolvedValue({ id: 'ws-1' });

    await controller.remove('ws-1', mockUser);
    expect(mockService.remove).toHaveBeenCalledWith('ws-1', 'user-1');
  });

  it('delegates getWorkspaceRooms to WorkspacesService', async () => {
    mockService.getWorkspaceRooms.mockResolvedValue([{ id: 'r-1' }]);

    const result = await controller.getWorkspaceRooms('ws-1', mockUser);
    expect(mockService.getWorkspaceRooms).toHaveBeenCalledWith('ws-1', 'user-1');
    expect(result).toHaveLength(1);
  });

  it('delegates createWorkspaceRoom to WorkspacesService', async () => {
    mockService.createWorkspaceRoom.mockResolvedValue({ id: 'r-1', name: 'Room 1' });

    const result = await controller.createWorkspaceRoom('ws-1', mockUser, { name: 'Room 1' });
    expect(mockService.createWorkspaceRoom).toHaveBeenCalledWith('ws-1', 'user-1', { name: 'Room 1' });
    expect(result.id).toBe('r-1');
  });

  it('delegates getInvite to WorkspacesService', async () => {
    mockService.getInvite.mockResolvedValue({ inviteUrl: '/w/team' });

    const result = await controller.getInvite('team', mockUser);
    expect(mockService.getInvite).toHaveBeenCalledWith('team', 'user-1');
    expect(result.inviteUrl).toBe('/w/team');
  });
});
