import { createHash } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { basename } from 'node:path';
import type { VideoSpec } from '@geovideo/scene-spec';
import type { PublicFile } from '@geovideo/render-worker';
import { PathSafetyError, resolveInside, toRelative } from './safe-path.js';
import type { Workspace } from './workspace.js';

export interface AssetContext {
  workspace: Workspace;
  /** apps/studio/public (the folder Remotion serves with staticFile). */
  studioPublicDir: string;
}

export interface PreparedAssets {
  /** Spec whose workspace-file asset URLs point at the copies the render can reach. */
  spec: VideoSpec;
  /** Files to copy into the render bundle's public/ folder. */
  publicFiles: PublicFile[];
  /** One message per rejected asset (empty = all fine). */
  issues: string[];
}

const REMOTE_RE = /^https?:\/\//i;
const DATA_RE = /^data:/i;
const DRIVE_PATH_RE = /^[a-zA-Z]:[\\/]/;
const SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;

/** Like resolveInside but a path-safety violation is `null` (the caller tries the next root). */
async function tryResolve(root: string, url: string, where: string): Promise<string | null> {
  try {
    return await resolveInside(root, url, where);
  } catch (error) {
    if (error instanceof PathSafetyError) return null;
    throw error;
  }
}

async function isFile(path: string): Promise<boolean> {
  return stat(path).then(
    (s) => s.isFile(),
    () => false,
  );
}

function safeName(file: string): string {
  const base = basename(file).replace(/[^A-Za-z0-9._-]+/g, '_');
  return base.replace(/^\.+/, '') || 'asset';
}

/**
 * Applies the asset policy to `spec.assets[].url`:
 *  - `http(s)://` and `data:` are used as they are;
 *  - `file:` and every other scheme are rejected;
 *  - anything else is a path: it must be a file inside the studio `public/` folder (kept as the
 *    relative path Remotion's staticFile expects) or inside the workspace (copied into the bundle
 *    as `ws/<hash>/<name>` and the URL rewritten). `..`, absolute paths elsewhere, drive letters,
 *    UNC paths and symlinks that escape are rejected.
 * Relative paths are looked up in the workspace first, then in studio `public/`.
 */
export async function prepareSpecAssets(
  spec: VideoSpec,
  ctx: AssetContext,
): Promise<PreparedAssets> {
  const issues: string[] = [];
  const publicFiles = new Map<string, PublicFile>();

  const assets = await Promise.all(
    spec.assets.map(async (asset, i) => {
      const where = `assets[${i}] "${asset.id}"`;
      const url = asset.url.trim();
      if (REMOTE_RE.test(url) || DATA_RE.test(url)) return asset;
      if (/^file:/i.test(url)) {
        issues.push(
          `${where}: URL "file:" không được phép. Đặt file vào workspace và dùng đường dẫn tương đối.`,
        );
        return asset;
      }
      if (SCHEME_RE.test(url) && !DRIVE_PATH_RE.test(url)) {
        issues.push(
          `${where}: kiểu URL "${url.split(':')[0]}:" không được phép (chỉ http(s):, data: hoặc đường dẫn trong workspace / studio public).`,
        );
        return asset;
      }

      try {
        // 1) workspace file -> copied into the bundle under ws/<hash>/<name>
        const inWorkspace = await tryResolve(ctx.workspace.root, url, where);
        if (inWorkspace && (await isFile(inWorkspace))) {
          const s = await stat(inWorkspace);
          const hash = createHash('sha1')
            .update(`${inWorkspace}|${s.size}|${s.mtimeMs}`)
            .digest('hex')
            .slice(0, 12);
          const publicPath = `ws/${hash}/${safeName(inWorkspace)}`;
          publicFiles.set(publicPath, { file: inWorkspace, publicPath });
          return { ...asset, url: publicPath };
        }
        // 2) studio public file -> same relative path (Remotion staticFile)
        const inStudio = await tryResolve(ctx.studioPublicDir, url, where);
        if (inStudio && (await isFile(inStudio))) {
          const publicPath = toRelative(ctx.studioPublicDir, inStudio);
          publicFiles.set(publicPath, { file: inStudio, publicPath });
          return { ...asset, url: publicPath };
        }
        if (!inWorkspace && !inStudio) {
          issues.push(
            `${where}: đường dẫn "${url}" không nằm trong workspace (${ctx.workspace.root}) hay apps/studio/public ` +
              '(không dùng "..", đường dẫn tuyệt đối ngoài thư mục, ký tự ổ đĩa hay symlink thoát ra ngoài).',
          );
        } else {
          issues.push(
            `${where}: không tìm thấy file "${url}" (đã tìm trong workspace và apps/studio/public). ` +
              'Chép file vào projects/<id>/assets/ rồi dùng đường dẫn tương đối so với workspace, hoặc dùng URL https://.',
          );
        }
      } catch (error) {
        issues.push(error instanceof Error ? error.message : String(error));
      }
      return asset;
    }),
  );

  return { spec: { ...spec, assets }, publicFiles: [...publicFiles.values()], issues };
}
