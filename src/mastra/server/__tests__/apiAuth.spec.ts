import { afterEach, describe, expect, it, mock } from "bun:test";

import {
  createApiAuthMiddleware,
  getApiToken,
  isAuthorizedRequest,
  isSameSecret,
} from "../apiAuth";

const TOKEN = "test-token";
const WORKFLOW_PATH = "/api/workflows";

const originalToken = process.env.API_TOKEN;

afterEach(() => {
  if (originalToken === undefined) delete process.env.API_TOKEN;
  else process.env.API_TOKEN = originalToken;
});

const isAuthorized = (
  authorization: string | undefined,
  path = WORKFLOW_PATH,
  method = "GET",
): boolean => isAuthorizedRequest({ method, path, authorization }, TOKEN);

describe("getApiToken", () => {
  it("is undefined when API_TOKEN is unset or blank", () => {
    delete process.env.API_TOKEN;
    expect(getApiToken()).toBeUndefined();
    process.env.API_TOKEN = "  ";
    expect(getApiToken()).toBeUndefined();
  });

  it("returns the trimmed token", () => {
    process.env.API_TOKEN = ` ${TOKEN}\n`;
    expect(getApiToken()).toBe(TOKEN);
  });
});

describe("isSameSecret", () => {
  it("matches only identical values, whatever their length", () => {
    expect(isSameSecret(TOKEN, TOKEN)).toBe(true);
    expect(isSameSecret("test-tokem", TOKEN)).toBe(false);
    expect(isSameSecret("test", TOKEN)).toBe(false);
    expect(isSameSecret(`${TOKEN}-longer`, TOKEN)).toBe(false);
    expect(isSameSecret("", TOKEN)).toBe(false);
  });
});

describe("isAuthorizedRequest", () => {
  it("accepts the bearer token with a case-insensitive scheme", () => {
    expect(isAuthorized(`Bearer ${TOKEN}`)).toBe(true);
    expect(isAuthorized(`bearer ${TOKEN}`)).toBe(true);
  });

  it.each([
    undefined,
    "",
    "Bearer",
    "Bearer ",
    "Bearer wrong",
    TOKEN,
    `Basic ${TOKEN}`,
    `Bearer ${TOKEN} extra`,
  ])("rejects the Authorization header %p", (authorization) => {
    expect(isAuthorized(authorization)).toBe(false);
  });

  it("exempts only GET and HEAD on /health", () => {
    expect(isAuthorized(undefined, "/health", "GET")).toBe(true);
    expect(isAuthorized(undefined, "/health", "HEAD")).toBe(true);
    expect(isAuthorized(undefined, "/health", "POST")).toBe(false);
    expect(isAuthorized(undefined, "/health/", "GET")).toBe(false);
    expect(isAuthorized(undefined, "/api/health", "GET")).toBe(false);
  });

  it.each(["/api", "/api/auth/capabilities", "/refresh-events", "/"])(
    "protects %s",
    (path) => {
      expect(isAuthorized(undefined, path)).toBe(false);
    },
  );
});

describe("createApiAuthMiddleware", () => {
  const { path, handler } = createApiAuthMiddleware(TOKEN);

  const run = async (authorization: string | undefined) => {
    const next = mock(async () => {});
    const context = {
      req: {
        method: "POST",
        path: WORKFLOW_PATH,
        header: () => authorization,
      },
      json: (body: unknown, status: number, headers: HeadersInit) =>
        Response.json(body, { status, headers }),
    } as unknown as Parameters<typeof handler>[0];
    const response = await handler(context, next);

    return { response, next };
  };

  it("applies to every path", () => {
    expect(path).toBe("*");
  });

  it("passes an authorized request on", async () => {
    const { response, next } = await run(`Bearer ${TOKEN}`);

    expect(response).toBeUndefined();
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("answers 401 JSON without echoing any token", async () => {
    const { response, next } = await run("Bearer wrong");

    expect(next).not.toHaveBeenCalled();
    expect(response).toBeInstanceOf(Response);
    expect((response as Response).status).toBe(401);
    expect((response as Response).headers.get("WWW-Authenticate")).toBe(
      "Bearer",
    );
    expect(await (response as Response).json()).toEqual({
      error: "Unauthorized",
    });
  });
});
