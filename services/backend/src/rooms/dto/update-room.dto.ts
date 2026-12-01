import { IsBoolean, IsOptional, IsString, MinLength } from 'class-validator';

export class UpdateRoomDto {
  @IsString()
  @IsOptional()
  @MinLength(2, { message: 'name must be at least 2 characters long' })
  name?: string;

  @IsString()
  @IsOptional()
  description?: string;

  @IsBoolean()
  @IsOptional()
  isPrivate?: boolean;
}
