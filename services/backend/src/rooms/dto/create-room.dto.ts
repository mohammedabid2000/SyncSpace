import { IsBoolean, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import {
  ROOM_DESCRIPTION_MAX_LENGTH,
  ROOM_NAME_MAX_LENGTH,
  ROOM_NAME_MIN_LENGTH,
  Trim,
} from '../../common/validation.js';

export class CreateRoomDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(ROOM_NAME_MIN_LENGTH, { message: `name must be at least ${ROOM_NAME_MIN_LENGTH} characters long` })
  @MaxLength(ROOM_NAME_MAX_LENGTH, { message: `name must be at most ${ROOM_NAME_MAX_LENGTH} characters long` })
  name: string;

  @Trim()
  @IsString()
  @IsOptional()
  @MaxLength(ROOM_DESCRIPTION_MAX_LENGTH, {
    message: `description must be at most ${ROOM_DESCRIPTION_MAX_LENGTH} characters long`,
  })
  description?: string;

  @IsBoolean()
  @IsOptional()
  isPrivate?: boolean;
}
