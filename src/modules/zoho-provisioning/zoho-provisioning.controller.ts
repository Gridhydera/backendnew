import { Controller, HttpCode, Inject, Param, Post, Req } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthService } from '../auth/auth.service';
import { ZohoProvisionResult, ZohoProvisioningService } from './zoho-provisioning.service';

@ApiTags('People and attendance')
@Controller('api/v1/employees')
export class ZohoProvisioningController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ZohoProvisioningService) private readonly provisioning: ZohoProvisioningService,
  ) {}

  @ApiOperation({
    summary: 'Provision or repair Zoho-only User account for an existing Employee',
    description: 'Admin-only, idempotent endpoint that creates or links an active Zoho User account without queuing SMTP invitation emails.',
  })
  @ApiParam({ name: 'id', required: true })
  @ApiResponse({ status: 200, description: 'Zoho sign-in provisioning result' })
  @ApiResponse({ status: 400, description: 'Invalid/external email or inactive employee' })
  @ApiResponse({ status: 403, description: 'Admin access required' })
  @ApiResponse({ status: 404, description: 'Employee not found' })
  @Post(':id/provision-zoho')
  @HttpCode(200)
  async provisionZoho(
    @Req() req: any,
    @Param('id') id: string,
  ): Promise<{ data: ZohoProvisionResult }> {
    await this.auth.authenticate(req);
    return { data: await this.provisioning.provisionEmployee(req.actor, id) };
  }
}
