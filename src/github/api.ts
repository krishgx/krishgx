/**
 * GitHub integration.
 *
 * Fetches every counter on the card plus the avatar image. Each counter is
 * best-effort and independent: if one fails, the caller keeps the value already
 * present in the profile data, so generation never hard-fails offline.
 */

import type { ProfileData, StatsSection } from "../data/profile.js";
import { getAll, getJson } from "./client.js";
import { countCode, type CodeTotals } from "./code.js";

export interface LiveStats {
  repos?: number;
  stars?: number;
  followers?: number;
  commits?: number;
  code?: CodeTotals;
}

export interface Credentials {
  /** Raises API rate limits; only public data is read with it. */
  token: string | undefined;
  /**
   * Optional personal token of the profile owner. When set, repos, commits and
   * lines of code also cover private repositories.
   */
  ownerToken: string | undefined;
}

interface Repo {
  full_name: string;
  fork: boolean;
  stargazers_count: number;
}

function formatCount(n: number): string {
  return n.toLocaleString("en-US");
}

/** Resolve to `undefined` with a warning instead of rejecting. */
async function optional<T>(
  label: string,
  task: Promise<T>,
): Promise<T | undefined> {
  try {
    return await task;
  } catch (err) {
    console.warn(`${label} unavailable, keeping saved value: ${(err as Error).message}`);
    return undefined;
  }
}

/** Fetch all live counters. Unreachable ones are left out of the result. */
export async function fetchStats(
  username: string,
  { token, ownerToken }: Credentials,
): Promise<LiveStats> {
  const activityToken = ownerToken ?? token;
  const publicRepos = getAll<Repo>(`/users/${username}/repos?type=owner`, token);
  const countedRepos = ownerToken
    ? getAll<Repo>("/user/repos?affiliation=owner", ownerToken)
    : publicRepos;

  const [user, starred, counted, commits, code] = await Promise.all([
    optional(
      "profile",
      getJson<{ followers: number }>(
        `/users/${username}`,
        token,
      ),
    ),
    optional("stars", publicRepos),
    optional("repos", countedRepos),
    optional(
      "commits",
      getJson<{ total_count: number }>(
        `/search/commits?q=author:${username}&per_page=1`,
        activityToken,
      ),
    ),
    optional(
      "lines of code",
      countedRepos.then((list) =>
        countCode(
          list.filter((r) => !r.fork).map((r) => r.full_name),
          username,
          activityToken,
        ),
      ),
    ),
  ]);

  const stats: LiveStats = {};
  if (user) stats.followers = user.followers;
  if (counted) stats.repos = counted.length;
  if (starred) {
    stats.stars = starred.reduce((sum, r) => sum + r.stargazers_count, 0);
  }
  if (commits) stats.commits = commits.total_count;
  if (code) stats.code = code;
  return stats;
}

/** Download the avatar bytes for mosaic processing. */
export async function fetchAvatar(url: string): Promise<Buffer> {
  const res = await fetch(url, {
    headers: { "User-Agent": "profile-svg-generator" },
  });
  if (!res.ok) throw new Error(`avatar fetch failed: ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Return a copy of `profile` with live stats merged into the stats section.
 * Only the fetched fields are overwritten; the rest are left untouched.
 */
export function applyStats(profile: ProfileData, live: LiveStats): ProfileData {
  const overrides: Record<string, string> = {};
  if (live.repos !== undefined) overrides.Repos = formatCount(live.repos);
  if (live.stars !== undefined) overrides.Stars = formatCount(live.stars);
  if (live.commits !== undefined) overrides.Commits = formatCount(live.commits);
  if (live.followers !== undefined)
    overrides.Followers = formatCount(live.followers);

  const sections = profile.sections.map((section) => {
    if (section.kind !== "stats") return section;
    const updated: StatsSection = {
      ...section,
      pairs: section.pairs.map(
        ([a, b]) =>
          [
            { ...a, value: overrides[a.key] ?? a.value },
            { ...b, value: overrides[b.key] ?? b.value },
          ] as [typeof a, typeof b],
      ),
      linesOfCode: live.code
        ? {
            total: formatCount(live.code.additions - live.code.deletions),
            additions: formatCount(live.code.additions),
            deletions: formatCount(live.code.deletions),
          }
        : section.linesOfCode,
    };
    return updated;
  });

  return { ...profile, sections };
}
