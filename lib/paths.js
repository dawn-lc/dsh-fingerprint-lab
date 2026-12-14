/**
 * Path display for the places a path becomes text a person can copy: the panel
 * row and the `/fp` command output. Both can end up in a screenshot or a pasted
 * log, so the home directory is collapsed to `~` and separators are normalized
 * to `/`. The value stays recognizable without carrying the account name.
 *
 * Nothing here touches the disk: the store is still opened by its real path.
 */

import { homedir } from 'node:os'

/** Windows paths compare case-insensitively; POSIX paths do not. */
function samePathPart(left, right, insensitive) {
  return insensitive ? left.toLowerCase() === right.toLowerCase() : left === right
}

/**
 * Collapse `home` to `~` and use `/` separators.
 *
 * A prefix only counts on a real boundary: `~/.dsh/x` collapses, `~x` does not,
 * because the second path is not inside the home directory.
 */
export function displayPath(path, home = homedir(), insensitive = process.platform === 'win32') {
  if (typeof path !== 'string' || path === '') return ''
  let value = path
  if (typeof home === 'string' && home !== '' && home !== '/') {
    const root = home.replace(/[\\/]+$/, '')
    if (root !== '' && samePathPart(value.slice(0, root.length), root, insensitive)) {
      const rest = value.slice(root.length)
      if (rest === '' || rest.startsWith('\\') || rest.startsWith('/')) value = '~' + rest
    }
  }
  return value.replace(/\\/g, '/')
}
