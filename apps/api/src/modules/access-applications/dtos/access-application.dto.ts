import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ArrayMaxSize,
  ArrayMinSize,
} from 'class-validator';

export class AccessApplicationDto {
  @IsIn(['individual', 'business'])
  entityType!: 'individual' | 'business';

  @IsString()
  @MinLength(2)
  @MaxLength(180)
  responsibleName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(220)
  legalName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(220)
  tradeName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  taxId?: string;

  @IsOptional()
  @IsIn(['replace', 'keep', 'clear'])
  taxIdMode?: 'replace' | 'keep' | 'clear';

  @IsString()
  @MinLength(2)
  @MaxLength(140)
  segment!: string;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  website?: string;

  @IsString()
  @MinLength(15)
  @MaxLength(1500)
  intendedUse!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @IsIn(['cards', 'pix', 'wallets', 'boleto'], { each: true })
  requestedMethods!: Array<'cards' | 'pix' | 'wallets' | 'boleto'>;

  @IsString()
  @MinLength(2)
  @MaxLength(180)
  contactName!: string;

  @IsEmail()
  @MaxLength(320)
  contactEmail!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(40)
  contactPhone!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  city?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2)
  state?: string;

  @IsBoolean()
  privacyAccepted!: boolean;
}

export class DecideAccessApplicationDto {
  @IsIn(['APPROVED', 'REJECTED', 'SUSPENDED', 'REVOKED'])
  status!: 'APPROVED' | 'REJECTED' | 'SUSPENDED' | 'REVOKED';

  @IsString()
  @MinLength(8)
  @MaxLength(1200)
  reason!: string;
}
