/**
 * Minimal GitHub REST client: shared headers, status checks and pagination.
 */

const API_ROOT = "https://api.github.com";
const PAGE_SIZE = 100;

export class GitHubError extends Error {
  constructor(
    readonly status: number,
    path: string,
  ) {
    super(`GitHub API ${status} for ${path}`);
  }
}

/** GET a REST path and parse the JSON body. Throws on any non-2xx status. */
export async function getJson<T>(
  path: string,
  token: string | undefined,
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "profile-svg-generator",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_ROOT}${path}`, { headers });
  if (!res.ok) throw new GitHubError(res.status, path);
  return (await res.json()) as T;
}

/** GET every page of a list endpoint. */
export async function getAll<T>(
  path: string,
  token: string | undefined,
): Promise<T[]> {
  const separator = path.includes("?") ? "&" : "?";
  const items: T[] = [];
  for (let page = 1; ; page++) {
    const batch = await getJson<T[]>(
      `${path}${separator}per_page=${PAGE_SIZE}&page=${page}`,
      token,
    );
    items.push(...batch);
    if (batch.length < PAGE_SIZE) return items;
  }
}
