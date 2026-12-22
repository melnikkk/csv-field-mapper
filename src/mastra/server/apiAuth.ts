import { createHash, timingSafeEqual } from "crypto";
import type { Config } from "@mastra/core/mastra";

type ServerMiddleware = Extract<
  NonNullable<NonNullable<Config["server"]>["middleware"]>,
  { path: string }
>;

type AuthRequest = {
  method: string;
  path: string;
  authorization: string | undefined;
};

const HEALTH_PATH = "/health";
const BEARER_PATTERN = /^Bearer +(.+)$/i;

export const getApiToken = (): string | undefined =>
  process.env.API_TOKEN?.trim() || undefined;

const digest = (value: string): Buffer =>
  createHash("sha256").update(value).digest();

// Digests have equal length, so the comparison leaks neither the token nor its length through timing.
export const isSameSecret = (actual: string, expected: string): boolean =>
  timingSafeEqual(digest(actual), digest(expected));

const isPublicRequest = ({ method, path }: AuthRequest): boolean =>
  path === HEALTH_PATH && (method === "GET" || method === "HEAD");

export const isAuthorizedRequest = (
  request: AuthRequest,
  token: string,
): boolean => {
  if (isPublicRequest(request)) return true;

  const presented = request.authorization?.match(BEARER_PATTERN)?.[1];

  return presented !== undefined && isSameSecret(presented, token);
};

export const createApiAuthMiddleware = (token: string): ServerMiddleware => ({
  path: "*",
  handler: async (context, next) => {
    const isAuthorized = isAuthorizedRequest(
      {
        method: context.req.method,
        path: context.req.path,
        authorization: context.req.header("Authorization"),
      },
      token,
    );

    if (!isAuthorized) {
      return context.json({ error: "Unauthorized" }, 401, {
        "WWW-Authenticate": "Bearer",
      });
    }

    await next();
  },
});
