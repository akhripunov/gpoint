import { Controller, Get, Header } from '@nestjs/common';
import { paymentSupportUrl } from './payment-support.js';

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function page(title: string, content: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} — GPoint</title></head><body><main><h1>${title}</h1>${content}</main></body></html>`;
}
function supportLink() {
  const url = paymentSupportUrl();
  return url ? `<p><a href="${escapeHtml(url)}">Contact payment support</a></p>` :
    '<p>Payment support is not configured. Do not enable payments until a support contact is available.</p>';
}

@Controller('payment-help')
export class PaymentHelpController {
  @Get('terms') @Header('Content-Type', 'text/html; charset=utf-8') @Header('Cache-Control', 'no-store')
  terms() {
    return page('GPoint purchase and refund terms',
      '<p>Feed and Reels are free. Plus provides paid access to the features shown before purchase. The price and payment terms are displayed in Telegram before confirmation.</p>' +
      '<p>Regular Plus renews every 30 days until canceled. The closed pilot offers one 30-day period without automatic renewal. Gifts are one-time purchases for the selected creator.</p>' +
      '<p>Cancel a recurring subscription through Telegram or the subscription controls in GPoint. Access continues until the paid period ends unless the payment is refunded.</p>' +
      '<p>For payment problems or refund requests, send /paysupport to the GPoint bot or use the contact below. Include the transaction reference when available. Never send passwords or bot tokens. Refunds are reviewed against the payment record and applicable rules.</p>' + supportLink());
  }
  @Get('support') @Header('Content-Type', 'text/html; charset=utf-8') @Header('Cache-Control', 'no-store')
  support() {
    return page('GPoint payment support',
      '<p>Send /paysupport to the GPoint bot for help with a Stars payment or a refund. Include the transaction reference when available. Never send passwords or bot tokens.</p>' + supportLink());
  }
}
