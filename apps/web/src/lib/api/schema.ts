import type { paths } from "./types";

type Json<T> = T extends { content: { "application/json": infer B } } ? B : never;

/** JSON body of a successful response, e.g. `Ok<"/v1/campaigns", "get">`. */
export type Ok<P extends keyof paths, M extends keyof paths[P], S extends number = 200> =
  paths[P][M] extends { responses: infer R } ? (S extends keyof R ? Json<R[S]> : never) : never;

/** JSON request body of an operation. */
export type Body<P extends keyof paths, M extends keyof paths[P]> =
  paths[P][M] extends { requestBody?: infer RB } ? (RB extends { content: { "application/json": infer B } } ? B : never) : never;

/** Query-string parameters of an operation. */
export type Query<P extends keyof paths, M extends keyof paths[P]> =
  paths[P][M] extends { parameters: { query?: infer Q } } ? NonNullable<Q> : never;
