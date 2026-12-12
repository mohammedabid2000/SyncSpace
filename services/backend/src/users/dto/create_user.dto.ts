import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import {
  AVATAR_MAX_LENGTH,
  AVATAR_MESSAGE,
  AVATAR_PATTERN,
  DISPLAY_NAME_MAX_LENGTH,
  EMAIL_MAX_LENGTH,
  Trim,
  USERNAME_MESSAGE,
  USERNAME_PATTERN,
} from '../../common/validation.js';

export class CreateUserDto {
  @IsUUID('all', { message: 'id must be a valid UUID' })
  @IsOptional()
  id?: string;

  @Trim()
  @IsString()
  @IsNotEmpty()
  @Matches(USERNAME_PATTERN, { message: USERNAME_MESSAGE })
  username: string;

  @Trim()
  @IsEmail({}, { message: 'Please provide a valid email address' })
  @MaxLength(EMAIL_MAX_LENGTH)
  @IsNotEmpty()
  email: string;

  @Trim()
  @IsString()
  @IsOptional()
  @MinLength(1, { message: 'displayName must not be empty' })
  @MaxLength(DISPLAY_NAME_MAX_LENGTH, {
    message: `displayName must be at most ${DISPLAY_NAME_MAX_LENGTH} characters`,
  })
  displayName?: string;

  @IsString()
  @IsOptional()
  @MaxLength(AVATAR_MAX_LENGTH, { message: AVATAR_MESSAGE })
  @Matches(AVATAR_PATTERN, { message: AVATAR_MESSAGE })
  avatar?: string;
}
