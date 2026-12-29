import { Inject } from '@nestjs/common';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { AuthService } from '../auth/auth.service';
import { PrismaService } from '../../database/prisma.service';
import { checkOperation } from '../workflows/access';

@WebSocketGateway({
  namespace: '/whatsapp',
  cors: {
    origin: (process.env.CORS_ORIGINS || 'http://localhost:3000').split(',').map((x) => x.trim()),
    credentials: true,
  },
})
export class WhatsappGateway implements OnGatewayConnection {
  @WebSocketServer() server!: Server;

  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(PrismaService) private readonly db: PrismaService,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const cookies = Object.fromEntries(
        String(client.handshake.headers.cookie || '')
          .split(';')
          .map((part) => part.trim().split('=').map(decodeURIComponent))
          .filter((pair) => pair.length === 2),
      );
      const token = typeof client.handshake.auth?.token === 'string' ? client.handshake.auth.token : null;
      const req: any = {
        headers: { authorization: token ? `Bearer ${token}` : undefined, 'x-grid-background': '1' },
        cookies,
        method: 'GET',
      };
      await this.auth.authenticate(req);
      const actor = req.actor;
      const roleRows = await this.db.resource.findMany({
        where: { organizationId: actor.organizationId, kind: 'roles', deletedAt: null },
        select: { id: true, data: true },
      });
      const fakeGraph: any = {
        actor,
        list: () => roleRows.map((r: any) => ({ id: r.id, ...(r.data as any) })),
      };
      checkOperation(fakeGraph, {
        module: 'WhatsApp',
        method: 'GET',
        path: '/api/v1/whatsapp/overview',
        fields: '',
        response: '',
        access: '',
      });
      client.join(`org:${actor.organizationId}`);
      client.data.actor = actor;
      client.emit('whatsapp:connected', { organizationId: actor.organizationId });
    } catch {
      client.emit('whatsapp:error', { message: 'Authentication or permission required' });
      client.disconnect(true);
    }
  }

  emitToOrg(organizationId: string, event: string, payload: unknown) {
    this.server?.to(`org:${organizationId}`).emit(event, payload);
  }
}
