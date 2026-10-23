import { IsInt, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class RefundChargeDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  amountCents?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
