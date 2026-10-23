import { Module } from '@nestjs/common';
import { ChargesModule } from '../charges/charges.module';
import { CheckoutLinksController, PublicCheckoutController } from './checkout.controller';
import { CheckoutService } from './checkout.service';

@Module({
  imports: [ChargesModule],
  controllers: [CheckoutLinksController, PublicCheckoutController],
  providers: [CheckoutService],
})
export class CheckoutModule {}
