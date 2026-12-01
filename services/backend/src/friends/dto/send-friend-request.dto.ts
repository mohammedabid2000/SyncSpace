import { IsOptional, IsString, IsUUID, MinLength } from 'class-validator';

export class SendFriendRequestDto {
  @IsUUID('all', { message: 'targetUserId must be a valid UUID' })
  @IsOptional()
  targetUserId?: string;

  @IsString()
  @MinLength(3, { message: 'targetUsername must be at least 3 characters long' })
  @IsOptional()
  targetUsername?: string;
}
