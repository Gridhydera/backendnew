import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Req } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiParam, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthService } from '../auth/auth.service';
import {
  DeletePersonCheckResult,
  DeletePersonRequestBody,
  DeletePersonResult,
  PeopleDeleteService,
} from './people-delete.service';

@ApiTags('People and attendance')
@Controller('api/v1/employees')
export class PeopleDeleteController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(PeopleDeleteService) private readonly peopleDelete: PeopleDeleteService,
  ) {}

  @ApiOperation({
    summary: 'Preflight dependency check for permanent person deletion',
    description: 'Admin-only check returning blockers, dependencies, backup status, and revocable session counts.',
  })
  @ApiParam({ name: 'id', required: true })
  @ApiResponse({ status: 200, description: 'Delete preflight report' })
  @ApiResponse({ status: 403, description: 'Admin access required' })
  @ApiResponse({ status: 404, description: 'Person not found in organization' })
  @Get(':id/delete-check')
  async checkDelete(
    @Req() req: any,
    @Param('id') id: string,
  ): Promise<{ data: DeletePersonCheckResult }> {
    await this.auth.authenticate(req);
    return { data: await this.peopleDelete.checkDelete(req.actor, id) };
  }

  @ApiOperation({
    summary: 'Permanently delete a person (Admin-only)',
    description:
      'Atomically revokes sessions/tokens/tickets and permanently deletes a dependency-free User and/or Employee record inside the caller organization. Requires confirm="DELETE".',
  })
  @ApiParam({ name: 'id', required: true })
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        confirm: { type: 'string', enum: ['DELETE'] },
        force: { type: 'boolean' },
        expectedUserId: { type: 'string', nullable: true },
        expectedEmployeeId: { type: 'string', nullable: true },
      },
      required: ['confirm'],
      additionalProperties: false,
    },
  })
  @ApiResponse({ status: 200, description: 'Person permanently deleted' })
  @ApiResponse({ status: 400, description: 'Confirmation text invalid' })
  @ApiResponse({ status: 403, description: 'Admin access required or protected Admin' })
  @ApiResponse({ status: 404, description: 'Person not found in organization' })
  @ApiResponse({ status: 409, description: 'Dependencies, backup gate, last Admin, or stale record blocker' })
  @Delete(':id/permanent')
  @HttpCode(200)
  async permanentlyDelete(
    @Req() req: any,
    @Param('id') id: string,
    @Body() body: DeletePersonRequestBody,
  ): Promise<{ data: DeletePersonResult }> {
    await this.auth.authenticate(req);
    return { data: await this.peopleDelete.permanentlyDelete(req.actor, id, body || {}) };
  }
}
