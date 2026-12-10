import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

export const DIRECT_MESSAGE_MAX_LENGTH = 2000;

export class SendDirectMessageDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1, { message: 'content must not be empty' })
  @MaxLength(DIRECT_MESSAGE_MAX_LENGTH, {
    message: `content must be at most ${DIRECT_MESSAGE_MAX_LENGTH} characters`,
  })
  content!: string;
}
