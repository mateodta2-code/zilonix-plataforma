// ver_github — PRs abiertos, issues, releases y últimos commits. Solo lectura,
// con GITHUB_TOKEN_LECTURA (token de grano fino, solo lectura del repo).
const REPO_DEFECTO = "mateodta2-code/zilonix-plataforma";

async function pedirGitHub<T>(ruta: string, token: string): Promise<T> {
  const res = await fetch(`https://api.github.com${ruta}`, {
    headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "zilonix-consejo" },
    signal: AbortSignal.timeout(10000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`GitHub respondió ${res.status} en ${ruta.split("?")[0]}`);
  return (await res.json()) as T;
}

type Pr = { number: number; title: string; user?: { login: string }; draft?: boolean; created_at: string; updated_at: string };
type Issue = Pr & { pull_request?: unknown; labels?: { name: string }[] };
type Release = { tag_name: string; name: string | null; published_at: string | null; author?: { login: string } };
type Commit = { sha: string; commit: { message: string; author?: { date?: string } }; author?: { login: string } | null };

export async function verGitHub(env: Record<string, string | undefined> = process.env) {
  const token = env.GITHUB_TOKEN_LECTURA;
  if (!token) return { error: "Falta GITHUB_TOKEN_LECTURA en Railway: todavía no se conectó GitHub." };
  const repo = env.GITHUB_REPO || REPO_DEFECTO;
  const [prs, issues, releases, commits] = await Promise.all([
    pedirGitHub<Pr[]>(`/repos/${repo}/pulls?state=open&per_page=30`, token),
    pedirGitHub<Issue[]>(`/repos/${repo}/issues?state=open&per_page=30`, token),
    pedirGitHub<Release[]>(`/repos/${repo}/releases?per_page=5`, token),
    pedirGitHub<Commit[]>(`/repos/${repo}/commits?per_page=15`, token),
  ]);
  return {
    repo,
    prsAbiertos: prs.map((p) => ({ numero: p.number, titulo: p.title, autor: p.user?.login, borrador: !!p.draft, creado: p.created_at, actualizado: p.updated_at })),
    issuesAbiertos: issues
      .filter((i) => !i.pull_request)
      .map((i) => ({ numero: i.number, titulo: i.title, autor: i.user?.login, etiquetas: (i.labels ?? []).map((l) => l.name), creado: i.created_at })),
    ultimosReleases: releases.map((r) => ({ version: r.tag_name, nombre: r.name, publicado: r.published_at, autor: r.author?.login })),
    ultimosCommits: commits.map((c) => ({ sha: c.sha.slice(0, 7), mensaje: c.commit.message.split("\n")[0].slice(0, 120), autor: c.author?.login ?? null, fecha: c.commit.author?.date })),
  };
}
