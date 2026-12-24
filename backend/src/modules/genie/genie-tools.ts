import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { Request } from 'express';
import { IdentityService } from '../identity/identity.service.js';
import type { Profile } from '../identity/profile.js';
import { McpServerFactory } from '../mcp/mcp-server.factory.js';
import type { Cart } from '../ordering/contracts.js';

@Injectable()
export class GenieTools {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(McpServerFactory) private readonly servers: McpServerFactory,
  ) {}

  // One authenticated pair per turn. Never share a client across shoppers.
  async withClient<T>(
    req: Pick<Request, 'headers'>,
    run: (client: Client, profile: Profile, sessionId: string) => Promise<T>,
    fitsRequest?: (cart: Cart) => boolean,
  ) {
    const { profile, sessionId } = await this.identity.webContext(req);
    const expected = req.headers['x-profile-id'];
    if (expected !== undefined && expected !== profile.id)
      throw new ConflictException('Active profile changed');
    const server = this.servers.create(profile, fitsRequest);
    const client = new Client({ name: 'twiggy-genie', version: '0.2.0' });
    const [local, remote] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(remote);
      await client.connect(local);
      return await run(client, profile, sessionId);
    } finally {
      await Promise.all([client.close(), server.close()]);
    }
  }
}
