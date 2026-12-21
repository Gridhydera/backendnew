import { Body, Controller, Get, HttpCode, Inject, Post, Query, Req, Res } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { WhatsappService, WhatsappWebhookResult, WhatsappWebhookVerifyQuery } from './whatsapp.service';

@ApiTags('WhatsApp')
@Controller('api/v1/whatsapp')
export class WhatsappController {
  constructor(@Inject(WhatsappService) private readonly whatsapp: WhatsappService) {}

  @ApiOperation({
    summary: 'Verify Meta WhatsApp Cloud API webhook',
    description: 'Validates hub.mode and hub.verify_token against WHATSAPP_WEBHOOK_VERIFY_TOKEN and returns raw hub.challenge.',
  })
  @ApiQuery({ name: 'hub.mode', required: true, type: String })
  @ApiQuery({ name: 'hub.verify_token', required: true, type: String })
  @ApiQuery({ name: 'hub.challenge', required: true, type: String })
  @ApiResponse({ status: 200, description: 'Raw hub.challenge echoed as text/plain' })
  @ApiResponse({ status: 403, description: 'Verification failed' })
  @Get('webhook')
  verifyWebhook(@Query() query: WhatsappWebhookVerifyQuery, @Res() res: Response): void {
    const challenge = this.whatsapp.verifySubscription(query);
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(challenge);
  }

  @ApiOperation({
    summary: 'Receive Meta WhatsApp Cloud API webhook events',
    description: 'Verifies X-Hub-Signature-256 against the raw request body using WHATSAPP_APP_SECRET and processes incoming messages and delivery/read statuses idempotently.',
  })
  @ApiBody({ schema: { type: 'object', additionalProperties: true } })
  @ApiResponse({ status: 200, description: 'Webhook event batch acknowledged' })
  @ApiResponse({ status: 401, description: 'Missing or invalid X-Hub-Signature-256 header' })
  @ApiResponse({ status: 503, description: 'WHATSAPP_APP_SECRET is not configured' })
  @Post('webhook')
  @HttpCode(200)
  async receiveWebhook(
    @Req() req: Request & { rawBody?: Buffer },
    @Body() body: unknown,
  ): Promise<WhatsappWebhookResult> {
    this.whatsapp.verifySignature(req.headers['x-hub-signature-256'], req.rawBody);
    return this.whatsapp.handleWebhookEvent(body);
  }
}
