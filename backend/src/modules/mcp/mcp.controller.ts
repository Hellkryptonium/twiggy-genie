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
import { CartService } from '../ordering/cart.service.js';
import { OrdersService } from '../ordering/orders.service.js';
import {
  previewOutput,
  placeInput,
  placeOutput,
  orderInput,
  orderOutput,
  addInput,
  removeInput,
  updateInput,
  cartOutput,
  noInput,
} from '../ordering/contracts.js';

async function toolResult(call: () => Promise<Record<string, unknown>>) {
  try {
    const data = await call();
    return {
      content: [{ type: 'text' as const, text: JSON.stringify(data) }],
      structuredContent: data,
    };
  } catch (error) {
    const text =
      error instanceof HttpException ? error.message : 'Tool request failed';
    return { isError: true, content: [{ type: 'text' as const, text }] };
  }
}

@Controller('mcp')
export class McpController {
  constructor(
    @Inject(IdentityService) private readonly identity: IdentityService,
    @Inject(CatalogueService) private readonly catalogue: CatalogueService,
    @Inject(CartService) private readonly cart: CartService,
    @Inject(OrdersService) private readonly orders: OrdersService,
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
    const server = new McpServer({ name: 'twiggy-genie', version: '0.2.0' });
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
    server.registerTool(
      'add_to_cart',
      {
        description:
          'Add an eligible dish by ID. Repeated calls increase quantity. Only one restaurant per cart.',
        inputSchema: addInput,
        outputSchema: cartOutput,
      },
      (input) =>
        toolResult(() =>
          this.cart.edit(profile.id, { action: 'add', ...input }),
        ),
    );
    server.registerTool(
      'view_cart',
      {
        description:
          'Read the current cart, total in INR and ETA. Check eligibility before previewing.',
        inputSchema: noInput,
        outputSchema: cartOutput,
        annotations: { readOnlyHint: true },
      },
      () => toolResult(() => this.cart.view(profile.id)),
    );
    server.registerTool(
      'update_cart_item',
      {
        description:
          'Set an absolute quantity or swap a dish. If the replacement is already present, quantities merge.',
        inputSchema: updateInput,
        outputSchema: cartOutput,
      },
      (input) =>
        toolResult(() =>
          this.cart.edit(profile.id, { action: 'update', ...input }),
        ),
    );
    server.registerTool(
      'remove_from_cart',
      {
        description: 'Remove the entire line for this dish ID.',
        inputSchema: removeInput,
        outputSchema: cartOutput,
      },
      (input) =>
        toolResult(() =>
          this.cart.edit(profile.id, { action: 'remove', ...input }),
        ),
    );
    server.registerTool(
      'preview_order',
      {
        description:
          'Show the complete cart, total and ETA. Ask the user for approval before calling place_order. Replaces earlier previews.',
        inputSchema: noInput,
        outputSchema: previewOutput,
      },
      () => toolResult(() => this.orders.preview(profile.id)),
    );
    server.registerTool(
      'place_order',
      {
        description:
          'Place only after the user approves the displayed preview. If SECOND_CONFIRMATION_REQUIRED, stop and ask again before resubmitting the same ID with confirm_high_value=true.',
        inputSchema: placeInput,
        outputSchema: placeOutput,
        annotations: { destructiveHint: true },
      },
      (input) => toolResult(() => this.orders.place(profile.id, input)),
    );
    server.registerTool(
      'track_order',
      {
        description:
          'Check your order status and cancellation eligibility by order_id.',
        inputSchema: orderInput,
        outputSchema: orderOutput,
        annotations: { readOnlyHint: true },
      },
      (input) =>
        toolResult(() => this.orders.track(profile.id, input.order_id)),
    );
    server.registerTool(
      'cancel_order',
      {
        description:
          'Cancel your order before preparation starts. Only cancel at the user’s request.',
        inputSchema: orderInput,
        outputSchema: orderOutput,
        annotations: { destructiveHint: true, idempotentHint: true },
      },
      (input) =>
        toolResult(() => this.orders.cancel(profile.id, input.order_id)),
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
