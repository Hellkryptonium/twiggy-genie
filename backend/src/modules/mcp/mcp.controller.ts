import { All, Controller, Inject, Req, Res } from '@nestjs/common';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { IdentityService } from '../identity/identity.service.js';
import { McpServerFactory } from './mcp-server.factory.js';

@Controller('mcp')
export class McpController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(McpServerFactory) private readonly servers: McpServerFactory,
  ) {}

  @All()
  async handle(@Req() req: Request, @Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('WWW-Authenticate', 'Bearer');
    const profile = await this.identity.profile(req, true);
    res.removeHeader('WWW-Authenticate');
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      res.status(405).end();
      return;
    }
    const server = this.servers.create(profile);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } finally {
      await server.close();
    }
  }
}
