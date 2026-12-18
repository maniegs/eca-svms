export interface ApiError extends Error {
  status: number;
  code?: string;
}

export async function apiRequest<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    csrfToken?: string;
  } = {},
): Promise<T> {
  const headers = new Headers();
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
  }
  if (options.csrfToken) {
    headers.set("X-CSRF-Token", options.csrfToken);
  }

  const response = await fetch(`/api/v1${path}`, {
    method: options.method ?? "GET",
    headers,
    credentials: "same-origin",
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  if (response.status === 204) {
    return undefined as T;
  }

  const payload = (await response.json()) as {
    error?: string;
    code?: string;
  };
  if (!response.ok) {
    const error = new Error(payload.error ?? "The request could not be completed") as ApiError;
    error.status = response.status;
    error.code = payload.code;
    throw error;
  }
  return payload as T;
}
