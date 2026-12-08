import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';

export class ReadDirectMessagesQuery {
  /** Return messages older than this message id (for loading earlier history). */
  @IsOptional()
  @IsUUID('all', { message: 'before must be a message id' })
  before?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
