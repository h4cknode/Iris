/**
 * What may be written into a memory: text a person can read. A memory is plain files that its
 * person opens and corrects, so nothing in them may be out of sight.
 */

// Characters a person cannot see: they could hide text in a file the person believes they have read.
const INVISIBLE = /[\u0000-\u0008\u000b-\u001f\u007f​-‏‪-‮⁠-⁩﻿]/;

/** Throws when `text` holds a character a person could not see. */
export function readable(text: string): void {
  if (INVISIBLE.test(text)) {
    throw new Error("Invisible characters are not allowed in memory: a person must be able to read it.");
  }
}
