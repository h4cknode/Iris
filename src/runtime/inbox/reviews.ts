/** Finish repository reviews already queued by older versions. */
import { lstatSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import type { RepositoryReview } from "../types.ts";

export function reviewAvailable(review: RepositoryReview): boolean {
  try {
    const root = realpathSync(review.root);
    const stat = statSync(root);
    const git = lstatSync(join(root, ".git"));
    return root === review.root && stat.dev === review.device && stat.ino === review.inode &&
      stat.isDirectory() && (git.isDirectory() || git.isFile());
  } catch {
    return false;
  }
}
