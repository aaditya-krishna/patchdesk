/** A process-environment-like record. `process.env` is assignable to it; tests pass plain objects. */
export type Env = Readonly<Record<string, string | undefined>>;
