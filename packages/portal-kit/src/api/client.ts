import {
  ApiErrorSchema,
  buildPath,
  type ErrorCode,
  type RouteBodyInput,
  type RouteDefinition,
  type RouteParamsInput,
  type RouteQueryInput,
  type RouteResponse,
} from "@carebridge/contracts";

export class ApiClientError extends Error {
  constructor(
    readonly code: ErrorCode | "network_error" | "invalid_response",
    readonly status: number,
    message: string,
    readonly requestId?: string,
    readonly details?: { path: string; message: string }[],
  ) {
    super(message);
    this.name = "ApiClientError";
  }
}

type CallArgs<R extends RouteDefinition> = (R extends { body: unknown }
  ? { body: RouteBodyInput<R> }
  : { body?: never }) &
  (R extends { params: unknown } ? { params: RouteParamsInput<R> } : { params?: never }) &
  (R extends { query: unknown } ? { query?: RouteQueryInput<R> } : { query?: never });

type ArgsTuple<R extends RouteDefinition> =
  object extends CallArgs<R> ? [args?: CallArgs<R>] : [args: CallArgs<R>];

export interface ApiClientOptions {
  baseUrl: string;
  getAccessToken(): string | null;
  /** Called once after a 401 on an authenticated request. Return a fresh token or null. */
  refreshAccessToken?(): Promise<string | null>;
  fetchImpl?: typeof fetch;
}

interface RequestParts {
  params?: Record<string, string> | undefined;
  query?: Record<string, unknown> | undefined;
  body?: unknown;
  form?: FormData | undefined;
}

function queryString(query: Record<string, unknown> | undefined): string {
  if (!query) return "";
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== "") search.set(key, String(value));
  }
  const text = search.toString();
  return text ? `?${text}` : "";
}

export class ApiClient {
  constructor(private readonly options: ApiClientOptions) {}

  /** JSON request. Response is validated against the contract. */
  async call<R extends RouteDefinition>(
    route: R,
    ...[args]: ArgsTuple<R>
  ): Promise<RouteResponse<R>> {
    const response = await this.request(route, (args ?? {}) as RequestParts);
    return this.parse(route, response);
  }

  /** multipart/form-data upload (the browser sets the boundary). */
  async upload<R extends RouteDefinition>(
    route: R,
    params: RouteParamsInput<R>,
    form: FormData,
  ): Promise<RouteResponse<R>> {
    const response = await this.request(route, { params: params as Record<string, string>, form });
    return this.parse(route, response);
  }

  /** Binary download. Returns the bytes and the file name the server suggested. */
  async download<R extends RouteDefinition>(
    route: R,
    params: RouteParamsInput<R>,
  ): Promise<{ blob: Blob; fileName: string }> {
    const response = await this.request(route, { params: params as Record<string, string> });
    if (!response.ok) throw await this.errorFrom(response);
    const header = response.headers.get("content-disposition") ?? "";
    const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
    const plain = /filename="([^"]+)"/i.exec(header)?.[1];
    return {
      blob: await response.blob(),
      fileName: encoded ? decodeURIComponent(encoded) : (plain ?? "document"),
    };
  }

  private async request(route: RouteDefinition, parts: RequestParts): Promise<Response> {
    const url =
      this.options.baseUrl.replace(/\/$/, "") +
      buildPath(route.path, parts.params) +
      queryString(parts.query);

    const send = async (token: string | null): Promise<Response> => {
      const headers: Record<string, string> = { Accept: "application/json" };
      if (parts.body !== undefined) headers["Content-Type"] = "application/json";
      if (token) headers["Authorization"] = `Bearer ${token}`;
      try {
        return await (this.options.fetchImpl ?? fetch)(url, {
          method: route.method,
          headers,
          credentials: "include",
          ...(parts.form
            ? { body: parts.form }
            : parts.body !== undefined
              ? { body: JSON.stringify(parts.body) }
              : {}),
        });
      } catch {
        throw new ApiClientError("network_error", 0, "Network request failed");
      }
    };

    const token = this.options.getAccessToken();
    let response = await send(token);
    if (response.status === 401 && token && this.options.refreshAccessToken) {
      const fresh = await this.options.refreshAccessToken();
      if (fresh) response = await send(fresh);
    }
    return response;
  }

  private async errorFrom(response: Response): Promise<ApiClientError> {
    const payload: unknown = await response.json().catch(() => undefined);
    const parsed = ApiErrorSchema.safeParse(payload);
    if (parsed.success) {
      const { code, message, requestId, details } = parsed.data.error;
      return new ApiClientError(code, response.status, message, requestId, details);
    }
    return new ApiClientError("invalid_response", response.status, "Unexpected error response");
  }

  private async parse<R extends RouteDefinition>(
    route: R,
    response: Response,
  ): Promise<RouteResponse<R>> {
    if (!response.ok) throw await this.errorFrom(response);
    const payload: unknown = await response.json().catch(() => undefined);
    const result = route.response.safeParse(payload);
    if (!result.success) {
      throw new ApiClientError(
        "invalid_response",
        response.status,
        "Response did not match the API contract",
      );
    }
    return result.data as RouteResponse<R>;
  }
}
