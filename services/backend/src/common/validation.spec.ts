import { describe, it, expect } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateUserDto } from '../users/dto/update_user.dto.js';
import { CreateRoomDto } from '../rooms/dto/create-room.dto.js';
import { UpdateRoomDto } from '../rooms/dto/update-room.dto.js';
import { SendFriendRequestDto } from '../friends/dto/send-friend-request.dto.js';

// Same options as the global ValidationPipe in main.ts.
async function errorsFor<T extends object>(dto: new () => T, body: object): Promise<string[]> {
  const instance = plainToInstance(dto, body);
  const errors = await validate(instance, { whitelist: true, forbidNonWhitelisted: true });
  return errors.map((error) => error.property);
}

describe('request validation', () => {
  describe('UpdateUserDto', () => {
    it('accepts what the profile and admin forms send', async () => {
      expect(await errorsFor(UpdateUserDto, { displayName: 'Lina' })).toEqual([]);
      expect(await errorsFor(UpdateUserDto, { displayName: 'Lina', avatar: '' })).toEqual([]);
      expect(await errorsFor(UpdateUserDto, { username: 'lina_42', displayName: 'Lina' })).toEqual([]);
      expect(
        await errorsFor(UpdateUserDto, { avatar: 'data:image/jpeg;base64,/9j/4AAQSkZJRg==' }),
      ).toEqual([]);
    });

    it('rejects a display name that is empty or longer than 100 characters', async () => {
      expect(await errorsFor(UpdateUserDto, { displayName: '   ' })).toEqual(['displayName']);
      expect(await errorsFor(UpdateUserDto, { displayName: 'x'.repeat(101) })).toEqual(['displayName']);
    });

    it('rejects an avatar that is not an inline image', async () => {
      expect(await errorsFor(UpdateUserDto, { avatar: 'https://tracker.example/pixel.png' })).toEqual(['avatar']);
      expect(await errorsFor(UpdateUserDto, { avatar: 'javascript:alert(1)' })).toEqual(['avatar']);
      expect(await errorsFor(UpdateUserDto, { avatar: 'data:text/html;base64,PGgxPg==' })).toEqual(['avatar']);
    });

    it('rejects usernames the auth service would refuse', async () => {
      expect(await errorsFor(UpdateUserDto, { username: 'no spaces' })).toEqual(['username']);
      expect(await errorsFor(UpdateUserDto, { username: 'x'.repeat(33) })).toEqual(['username']);
    });

    it('rejects unknown fields', async () => {
      expect(await errorsFor(UpdateUserDto, { globalRole: 'ADMIN' })).toEqual(['globalRole']);
    });
  });

  describe('room names', () => {
    it('accepts 3 to 40 characters, trimmed', async () => {
      expect(await errorsFor(CreateRoomDto, { name: '  Movie night  ' })).toEqual([]);
      expect(await errorsFor(UpdateRoomDto, { name: 'abc', maxMembers: 4 })).toEqual([]);
    });

    it('rejects names outside 3 to 40 characters and long descriptions', async () => {
      expect(await errorsFor(CreateRoomDto, { name: 'ab' })).toEqual(['name']);
      expect(await errorsFor(CreateRoomDto, { name: 'x'.repeat(41) })).toEqual(['name']);
      expect(await errorsFor(UpdateRoomDto, { name: 'x'.repeat(41) })).toEqual(['name']);
      expect(
        await errorsFor(CreateRoomDto, { name: 'Movie night', description: 'x'.repeat(501) }),
      ).toEqual(['description']);
    });
  });

  describe('SendFriendRequestDto', () => {
    it('rejects a target username that cannot exist', async () => {
      expect(await errorsFor(SendFriendRequestDto, { targetUsername: 'lina_42' })).toEqual([]);
      expect(await errorsFor(SendFriendRequestDto, { targetUsername: 'x'.repeat(200) })).toEqual(['targetUsername']);
    });
  });
});
