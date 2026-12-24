/** What can go wrong with a request to ChatGPT, told apart by who can put it right and when. */

/** A failure a person can act on. Its message is the one line the program ends with. */
export class Plain extends Error {}

/** One that may pass by itself. `wait` is how many seconds the service asked to be left alone. */
export class Passing extends Plain {
  constructor(message: string, readonly wait = 0) { super(message); }
}

/** One that only the person can put right, by signing in again. */
export class Yours extends Plain {}

/** A picture of the request that the service would not take. Iris asks again without them. */
export class Unseen extends Plain {}
