import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateWorkspaceRoomDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(2, { message: 'name must be at least 2 characters long' })
  @MaxLength(50, { message: 'name must not exceed 50 characters' })
  name: string;

  @IsString()
  @IsOptional()
  @MaxLength(255, { message: 'description must not exceed 255 characters' })
  description?: string;

  @IsBoolean()
  @IsOptional()
  isPrivate?: boolean;
}
