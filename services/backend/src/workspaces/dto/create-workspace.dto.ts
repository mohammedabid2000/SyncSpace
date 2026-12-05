import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateWorkspaceDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(2, { message: 'name must be at least 2 characters long' })
  @MaxLength(50, { message: 'name must not exceed 50 characters' })
  name: string;

  @IsString()
  @IsOptional()
  @Matches(/^[a-z0-9-]+$/, {
    message: 'slug can only contain lowercase letters, numbers, and hyphens',
  })
  @MinLength(2, { message: 'slug must be at least 2 characters long' })
  @MaxLength(50, { message: 'slug must not exceed 50 characters' })
  slug?: string;

  @IsString()
  @IsOptional()
  @MaxLength(255, { message: 'description must not exceed 255 characters' })
  description?: string;
}
