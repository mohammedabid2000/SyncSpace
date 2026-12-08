import { IsBoolean, IsInt, IsOptional, Max, Min, IsString, MinLength } from 'class-validator';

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

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  maxMembers?: number | null;
}
