import type { UpdateCheckResult } from './types.js';

const REPO_SLUG = 'zachpro1935/agy-orbit';
const RELEASES_PAGE_URL = `https://github.com/${REPO_SLUG}/releases`;

export function parseSemver(version: string): [number, number, number] {
  const cleaned = version.trim().replace(/^v/i, '').split('-')[0];
  const parts = cleaned.split('.').map((p) => Number.parseInt(p, 10));
  return [
    Number.isFinite(parts[0]) ? parts[0] : 0,
    Number.isFinite(parts[1]) ? parts[1] : 0,
    Number.isFinite(parts[2]) ? parts[2] : 0,
  ];
}

/** Returns >0 if a > b, <0 if a < b, 0 if equal */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] - pb[i];
  }
  return 0;
}

const UPDATE_COMMANDS = {
  agyCli: `agy plugin install https://github.com/${REPO_SLUG}`,
  windowsPs: `irm https://raw.githubusercontent.com/${REPO_SLUG}/main/scripts/install.ps1 | iex`,
  unixSh: `curl -fsSL https://raw.githubusercontent.com/${REPO_SLUG}/main/scripts/install.sh | sh`,
};

export async function checkForUpdates(currentVersion = '0.1.0'): Promise<UpdateCheckResult> {
  const checkedAt = new Date().toISOString();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const headers = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'agy-orbit-update-checker',
    };

    const res = await fetch(`https://api.github.com/repos/${REPO_SLUG}/releases/latest`, {
      headers,
      signal: controller.signal,
    });

    if (res.ok) {
      const data = (await res.json()) as { tag_name?: string; html_url?: string };
      const latest = data.tag_name?.trim() || null;
      const updateAvailable = latest ? compareSemver(latest, currentVersion) > 0 : false;
      return {
        currentVersion,
        latestVersion: latest,
        updateAvailable,
        releaseUrl: data.html_url || RELEASES_PAGE_URL,
        checkedAt,
        note: updateAvailable
          ? `New version ${latest} is available.`
          : 'You are on the latest release.',
        updateCommands: UPDATE_COMMANDS,
      };
    }

    if (res.status === 404) {
      // Fallback to tags if no formal GitHub Release has been published yet
      const tagsRes = await fetch(`https://api.github.com/repos/${REPO_SLUG}/tags?per_page=1`, {
        headers,
        signal: controller.signal,
      });
      if (tagsRes.ok) {
        const tags = (await tagsRes.json()) as Array<{ name?: string }>;
        const latestTag = tags[0]?.name?.trim() || null;
        if (latestTag) {
          const updateAvailable = compareSemver(latestTag, currentVersion) > 0;
          return {
            currentVersion,
            latestVersion: latestTag,
            updateAvailable,
            releaseUrl: RELEASES_PAGE_URL,
            checkedAt,
            note: updateAvailable
              ? `Tag ${latestTag} is available.`
              : 'Up to date with latest tag.',
            updateCommands: UPDATE_COMMANDS,
          };
        }
      }

      return {
        currentVersion,
        latestVersion: null,
        updateAvailable: false,
        releaseUrl: RELEASES_PAGE_URL,
        checkedAt,
        note: 'No published releases found on GitHub yet.',
        updateCommands: UPDATE_COMMANDS,
      };
    }

    return {
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: RELEASES_PAGE_URL,
      checkedAt,
      note: `GitHub returned HTTP ${res.status}.`,
      updateCommands: UPDATE_COMMANDS,
    };
  } catch (err) {
    return {
      currentVersion,
      latestVersion: null,
      updateAvailable: false,
      releaseUrl: RELEASES_PAGE_URL,
      checkedAt,
      note: `Unable to reach GitHub: ${err instanceof Error ? err.message : String(err)}`,
      updateCommands: UPDATE_COMMANDS,
    };
  } finally {
    clearTimeout(timer);
  }
}
