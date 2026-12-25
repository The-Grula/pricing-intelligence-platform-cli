import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { run } from '../src/cli.ts';

export const environmentId = '11111111-1111-4111-8111-111111111111';
export const organizationId = '22222222-2222-4222-8222-222222222222';
export const itemId = '33333333-3333-4333-8333-333333333333';
export const token = 'pip_test-token';

export interface RecordedRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingHttpHeaders;
  body: unknown;
}

export interface FakeResponse {
  status?: number;
  body?: unknown;
  text?: string;
  headers?: Record<string, string>;
  disconnect?: true;
}

export interface Result {
  exitCode: number;
  output: string;
  json: unknown;
  error: Record<string, unknown> | undefined;
}

type Handler = (request: RecordedRequest) => FakeResponse;

export function page(items: unknown[], hasNextPage = false): FakeResponse {
  return { body: { items, total: items.length, pageIndex: 1, itemsPerPage: 100, hasNextPage, hasPreviousPage: false } };
}

export class FakeApi {
  readonly requests: RecordedRequest[] = [];
  readonly delays: number[] = [];
  readonly folder = mkdtempSync(join(tmpdir(), 'grula-cli-'));
  readonly #handlers = new Map<string, Handler>();
  #server: Server | undefined;
  url = '';

  async start(): Promise<this> {
    this.#server = createServer(async (incoming, outgoing) => {
      const url = new URL(incoming.url ?? '/', 'http://localhost');
      const text = (await buffer(incoming)).toString('utf8');
      const request = {
        method: incoming.method ?? '',
        path: url.pathname,
        query: url.searchParams,
        headers: incoming.headers,
        body: text ? (JSON.parse(text) as unknown) : undefined,
      };
      this.requests.push(request);
      const response = this.#handlers.get(`${request.method} ${request.path}`)?.(request) ?? { status: 404 };

      if (response.disconnect) {
        incoming.socket.destroy();
        return;
      }

      const responseText = response.text ?? (response.body === undefined ? '' : JSON.stringify(response.body));
      outgoing.writeHead(response.status ?? 200, { 'Content-Type': 'application/json; charset=utf-8', ...response.headers });
      outgoing.end(responseText);
    });
    await new Promise<void>((resolve) => this.#server?.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.#server.address() as AddressInfo).port}`;
    return this;
  }

  stop(): void {
    this.#server?.close();
    this.#server?.closeAllConnections();
    rmSync(this.folder, { recursive: true, force: true });
  }

  on(methodAndPath: string, ...responses: (FakeResponse | Handler)[]): this {
    let calls = 0;
    this.#handlers.set(methodAndPath, (request) => {
      const response = responses[Math.min(calls++, responses.length - 1)] ?? {};
      return typeof response === 'function' ? response(request) : response;
    });
    return this;
  }

  withEnvironments(...environments: { id: string; name: string }[]): this {
    return this.on('GET /api/v1/organizations', page([{ id: organizationId, name: 'ACME' }])).on(
      `GET /api/v1/organizations/${organizationId}/environments`,
      page(environments),
    );
  }

  async run(args: string[], options: { env?: Record<string, string | undefined>; stdin?: string } = {}): Promise<Result> {
    let output = '';
    let errorText = '';
    const exitCode = await run(args, {
      env: {
        GRULA_TOKEN: token,
        GRULA_API_URL: this.url,
        GRULA_CONFIG_DIR: this.folder,
        GRULA_ENVIRONMENT_ID: environmentId,
        ...options.env,
      },
      readStdin: async () => Buffer.from(options.stdin ?? ''),
      isStdinInteractive: options.stdin === undefined,
      writeOutput: (text) => {
        output += text.toString();
      },
      writeError: (text) => {
        errorText += text;
      },
      sleep: async (milliseconds) => {
        this.delays.push(milliseconds);
      },
    });

    return {
      exitCode,
      output,
      get json() {
        return JSON.parse(output) as unknown;
      },
      error: errorText ? (JSON.parse(errorText) as { error: Record<string, unknown> }).error : undefined,
    };
  }
}
