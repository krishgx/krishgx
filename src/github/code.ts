/**
 * Lines-of-code counter.
 *
 * GitHub's own per-contributor totals include lockfiles, committed dependencies
 * and data dumps, which can outweigh real code many times over. This module
 * instead asks GitHub which commits belong to the user, then measures those
 * commits with git, counting source files only.
 */

import { execFile, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { getAll, GitHubError } from "./client.js";

const run = promisify(execFile);

/** Repositories measured at the same time. */
const CONCURRENCY = 6;

/** Files above this size are not hand-written source, so skip the download. */
const MAX_BLOB = "200k";

const SOURCE_EXTENSIONS = [
  "astro", "bash", "c", "cc", "cjs", "cpp", "cs", "css", "cts", "dart", "ex",
  "exs", "go", "graphql", "h", "hpp", "html", "java", "js", "jsx", "kt", "less",
  "lua", "mjs", "mts", "php", "prisma", "proto", "ps1", "py", "rb", "rs",
  "sass", "scala", "scss", "sh", "sql", "svelte", "swift", "ts", "tsx", "vue",
  "zsh",
];

const EXCLUDED_DIRECTORIES = [
  ".next", ".venv", "__pycache__", "build", "coverage", "dist", "env",
  "generated", "node_modules*", "out", "site-packages", "third_party", "vendor",
  "venv",
];

const PATHSPECS = [
  ...SOURCE_EXTENSIONS.map((ext) => `:(glob)**/*.${ext}`),
  ...EXCLUDED_DIRECTORIES.map((dir) => `:(exclude,glob)**/${dir}/**`),
  ":(exclude,glob)**/*.min.*",
];

export interface CodeTotals {
  additions: number;
  deletions: number;
}

/** Git environment: never prompt, and keep the token out of argv and URLs. */
function gitEnv(token: string | undefined): NodeJS.ProcessEnv {
  const config: [string, string][] = [["credential.helper", ""]];
  if (token) {
    const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
    config.push([
      "http.https://github.com/.extraheader",
      `Authorization: Basic ${basic}`,
    ]);
  }
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    GIT_TERMINAL_PROMPT: "0",
    GIT_CONFIG_COUNT: String(config.length),
  };
  config.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return env;
}

/** Commits on the default branch that GitHub attributes to `username`. */
async function authoredCommits(
  repo: string,
  username: string,
  token: string | undefined,
): Promise<string[]> {
  try {
    const commits = await getAll<{ sha: string }>(
      `/repos/${repo}/commits?author=${username}`,
      token,
    );
    return commits.map((c) => c.sha);
  } catch (err) {
    // 409 is how GitHub reports a repository with no commits yet.
    if (err instanceof GitHubError && err.status === 409) return [];
    throw err;
  }
}

/** Sum source lines added and deleted by `shas`. Merge commits count as zero. */
function measure(
  gitDir: string,
  shas: string[],
  env: NodeJS.ProcessEnv,
): Promise<CodeTotals> {
  return new Promise((resolve, reject) => {
    const git = spawn(
      "git",
      ["-C", gitDir, "diff-tree", "--stdin", "--root", "-r", "-M", "--numstat",
        "--no-commit-id", "--", ...PATHSPECS],
      { env, stdio: ["pipe", "pipe", "inherit"] },
    );
    let output = "";
    git.stdout.setEncoding("utf8").on("data", (chunk) => (output += chunk));
    git.on("error", reject);
    git.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`git diff-tree exited with ${code}`));
        return;
      }
      const totals: CodeTotals = { additions: 0, deletions: 0 };
      for (const line of output.split("\n")) {
        const match = /^(\d+)\t(\d+)\t/.exec(line);
        if (!match) continue;
        totals.additions += Number(match[1]);
        totals.deletions += Number(match[2]);
      }
      resolve(totals);
    });
    git.stdin.end(`${shas.join("\n")}\n`);
  });
}

/**
 * Total source lines `username` added and deleted across `repos`
 * (`owner/name`). Throws if any repository fails, so a partial sum is never
 * mistaken for the real total.
 */
export async function countCode(
  repos: string[],
  username: string,
  token: string | undefined,
): Promise<CodeTotals> {
  const workspace = await mkdtemp(join(tmpdir(), "profile-code-"));
  const env = gitEnv(token);
  const totals: CodeTotals = { additions: 0, deletions: 0 };
  const queue = [...repos.entries()];

  async function worker(): Promise<void> {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [index, repo] = next;
      const shas = await authoredCommits(repo, username, token);
      if (shas.length === 0) continue;

      const gitDir = join(workspace, `${index}.git`);
      await run(
        "git",
        ["clone", "--quiet", "--bare", "--single-branch",
          `--filter=blob:limit=${MAX_BLOB}`, `https://github.com/${repo}.git`,
          gitDir],
        { env },
      );
      const { additions, deletions } = await measure(gitDir, shas, env);
      totals.additions += additions;
      totals.deletions += deletions;
    }
  }

  try {
    const workers = await Promise.allSettled(
      Array.from({ length: CONCURRENCY }, worker),
    );
    for (const result of workers) {
      if (result.status === "rejected") throw result.reason;
    }
    return totals;
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}
