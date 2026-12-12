import { IsOptional, IsString, IsUUID, Matches } from 'class-validator';
import { Trim, USERNAME_PATTERN } from '../../common/validation.js';

export class SendFriendRequestDto {
  @IsUUID('all', { message: 'targetUserId must be a valid UUID' })
  @IsOptional()
  targetUserId?: string;

  @Trim()
  @IsString()
  @Matches(USERNAME_PATTERN, { message: 'targetUsername must be a valid username' })
  @IsOptional()
  targetUsername?: string;
}
