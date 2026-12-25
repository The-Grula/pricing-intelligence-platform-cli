import { readFileSync } from 'node:fs';
import { ApiClient } from './client.ts';
import type { Effect } from './commands.ts';
import { getApiUrl, getToken, isReadOnly, readConfig, requireUuid, type SavedConfig, type Token } from './config.ts';
import { CliError, ExitCode, invalidInput } from './errors.ts';
import type { components } from './generated/api.ts';
import type { Runtime } from './runtime.ts';

type OrganizationPage = components['schemas']['IPagedOfOrganizationReadModel'];
type EnvironmentPage = components['schemas']['IPagedOfEnvironmentReadModel'];

export interface NamedId {
  id: string;
  name: string;
}

export interface OrganizationWithEnvironments extends NamedId {
  environments: NamedId[];
}

export const packageVersion = (
  JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }
).version;

const maxPageSize = 100;

export class Session {
  readonly runtime: Runtime;
  readonly config: SavedConfig;
  readonly apiUrl: string;
  readonly #organizationOption: string | undefined;
  readonly #environmentOption: string | undefined;
  #client: ApiClient | undefined;

  constructor(runtime: Runtime, options: { organization?: string; environment?: string } = {}) {
    this.runtime = runtime;
    this.config = readConfig(runtime.env);
    this.apiUrl = getApiUrl(runtime.env);
    this.#organizationOption = options.organization;
    this.#environmentOption = options.environment;
  }

  get token(): Token {
    return getToken(this.runtime.env, this.config);
  }

  get client(): ApiClient {
    this.#client ??= new ApiClient(this.runtime, this.apiUrl, this.token.value, packageVersion);
    return this.#client;
  }

  get organizationId(): string | undefined {
    if (this.#organizationOption !== undefined) return requireUuid(this.#organizationOption, '--organization');
    if (this.runtime.env.GRULA_ORGANIZATION_ID) return requireUuid(this.runtime.env.GRULA_ORGANIZATION_ID, 'GRULA_ORGANIZATION_ID');
    return this.config.organization;
  }

  getChosenEnvironmentId(fromFile?: unknown): string | undefined {
    const option = this.#environmentOption && requireUuid(this.#environmentOption, '--environment');

    if (typeof fromFile === 'string') {
      const inFile = requireUuid(fromFile, 'environmentId in the file');

      if (option && option.toLowerCase() !== inFile.toLowerCase()) {
        throw invalidInput('--environment and environmentId in the file name different Environments.');
      }

      return inFile;
    }

    if (option) return option;
    if (this.runtime.env.GRULA_ENVIRONMENT_ID) return requireUuid(this.runtime.env.GRULA_ENVIRONMENT_ID, 'GRULA_ENVIRONMENT_ID');
    return this.config.environment;
  }

  async resolveEnvironmentId(effect: Effect, fromFile?: unknown): Promise<string> {
    const chosen = this.getChosenEnvironmentId(fromFile);

    if (chosen) {
      return chosen;
    }

    const organizations = await this.listOrganizationsWithEnvironments();
    const choices = organizations.flatMap((organization) =>
      organization.environments.map(({ id, name }) => ({ id, name, organization: organization.name })),
    );

    if (effect === 'read' && choices.length === 1) {
      return choices[0]!.id;
    }

    throw new CliError(
      ExitCode.InvalidInput,
      'environment_required',
      effect === 'read' ? 'Choose an Environment.' : 'A change needs an explicitly chosen Environment.',
      { hint: 'Pass --environment <id>, set GRULA_ENVIRONMENT_ID, or run "grula config set environment <id>".', choices },
    );
  }

  async resolveOrganizationId(): Promise<string> {
    if (this.organizationId) {
      return this.organizationId;
    }

    const organizations = await this.listOrganizations();

    if (organizations.length === 1) {
      return organizations[0]!.id;
    }

    throw new CliError(ExitCode.InvalidInput, 'organization_required', 'Choose an Organization.', {
      hint: 'Pass --organization <id>, set GRULA_ORGANIZATION_ID, or run "grula config set organization <id>".',
      choices: organizations,
    });
  }

  async listOrganizations(): Promise<NamedId[]> {
    return this.#listAll<OrganizationPage>('/api/v1/organizations');
  }

  async listOrganizationsWithEnvironments(): Promise<OrganizationWithEnvironments[]> {
    const all = await this.listOrganizations();
    const organizations = this.organizationId ? all.filter(({ id }) => id === this.organizationId?.toLowerCase()) : all;

    return Promise.all(
      organizations.map(async (organization) => ({
        ...organization,
        environments: await this.#listAll<EnvironmentPage>(`/api/v1/organizations/${organization.id}/environments`),
      })),
    );
  }

  async #listAll<TPage extends OrganizationPage | EnvironmentPage>(path: string): Promise<NamedId[]> {
    const found: NamedId[] = [];

    for (let page = 1; ; page++) {
      const result = await this.client.getJson<TPage>(path, [
        ['pageIndex', String(page)],
        ['itemsPerPage', String(maxPageSize)],
      ]);
      found.push(...(result.items ?? []).map(({ id, name }) => ({ id: id ?? '', name: name ?? '' })));

      if (!result.hasNextPage) {
        return found;
      }
    }
  }

  requireAllowed(effect: Effect): void {
    if (effect !== 'read' && isReadOnly(this.runtime.env)) {
      throw new CliError(ExitCode.NotPermitted, 'read_only', 'GRULA_READ_ONLY is set, so changes are refused.');
    }
  }
}
