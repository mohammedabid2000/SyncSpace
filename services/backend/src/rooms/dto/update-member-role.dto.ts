import { IsEnum, IsNotEmpty } from 'class-validator';
import { RoomRole } from '@prisma/client';

export class UpdateMemberRoleDto {
  @IsEnum(RoomRole, { message: 'role must be one of: OWNER, MODERATOR, MEMBER' })
  @IsNotEmpty()
  role: RoomRole;
}
