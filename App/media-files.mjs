import fs from 'node:fs/promises';
import path from 'node:path';

export const videoExtensions = new Set(['.m4v', '.mov', '.mp4', '.ogv', '.webm']);
const imageExtensions = new Set(['.avif', '.bmp', '.gif', '.heic', '.heif', '.jpeg', '.jpg', '.png', '.tif', '.tiff', '.webp']);
export const mediaExtensions = new Set([...imageExtensions, ...videoExtensions]);

export function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return Boolean(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative));
}

export async function* walkMedia(root, extensions, excludedDirectory, onUnreadable = () => {}) {
  async function* walk(directory) {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (directory === root) throw error;
      onUnreadable();
      return;
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory() && path.relative(excludedDirectory, filename) !== '') {
        yield* walk(filename);
      } else if (entry.isFile()) {
        const extension = path.extname(entry.name).toLowerCase();
        if (extensions.has(extension)) {
          yield { filename, relative: path.relative(root, filename).split(path.sep).join('/'), extension };
        }
      }
    }
  }
  yield* walk(root);
}
