import {
  All,
  Controller,
  HttpException,
  Inject,
  Req,
  Res,
} from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Request, Response } from 'express';
import { CatalogueService } from '../catalogue/catalogue.service.js';
import {
  menuInput,
  menuOutput,
  searchInput,
  searchOutput,
} from '../catalogue/contracts.js';
import { IdentityService } from '../identity/identity.service.js';

async function toolResult(call: () => Promise<Record<string, unknown>>) {
  try {
    const data = await call();
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(data) }],
      structuredContent: data,
    };
  } catch (error) {
    const text =
      error instanceof HttpException
        ? error.message
        : 'Catalogue request failed';
    return { isError: true, content: [{ type: 'text' as const, text }] };
  }
}

@Controller('mcp')
export class McpController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(CatalogueService) private readonly catalogue: CatalogueService,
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
    // A stateless transport per request keeps identity out of shared server state.
    const server = new McpServer({ name: 'twiggy-genie', version: '0.1.0' });
    server.registerTool(
      'search_restaurants',
      {
        description:
          'Find open restaurants in your delivery city with matching dishes. Up to three dishes per restaurant. Prices in INR.',
        inputSchema: searchInput,
        outputSchema: searchOutput,
        annotations: { readOnlyHint: true },
      },
      (input) => toolResult(() => this.catalogue.search(profile, input)),
    );
    server.registerTool(
      'get_menu',
      {
        description:
          'List eligible dishes for an open restaurant by its original restaurant_id. Prices in INR.',
        inputSchema: menuInput,
        outputSchema: menuOutput,
        annotations: { readOnlyHint: true },
      },
      (input) => toolResult(() => this.catalogue.menu(profile, input)),
    );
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
