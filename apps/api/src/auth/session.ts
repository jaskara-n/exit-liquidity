import type { FastifyReply, FastifyRequest } from "fastify";
import { jwtVerify, SignJWT } from "jose";

export const SESSION_COOKIE = "el_session";
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

declare module "fastify" {
  interface FastifyRequest {
    /** Wallet address of the signed-in user. Set by `requireWallet`. */
    wallet: string;
  }
}

export function createSessions(secret: string, options: { secureCookie: boolean }) {
  const key = new TextEncoder().encode(secret);

  async function issue(reply: FastifyReply, address: string) {
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(address)
      .setIssuedAt()
      .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
      .sign(key);

    reply.setCookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: options.secureCookie,
      path: "/",
      maxAge: SESSION_TTL_SECONDS,
    });
  }

  function clear(reply: FastifyReply) {
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
  }

  /** preHandler: rejects requests without a valid session and sets `request.wallet`. */
  async function requireWallet(request: FastifyRequest, reply: FastifyReply) {
    const token = request.cookies[SESSION_COOKIE];
    if (token) {
      try {
        const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"] });
        if (payload.sub) {
          request.wallet = payload.sub;
          return;
        }
      } catch {
        // Expired or tampered token: fall through to 401.
      }
    }
    return reply
      .code(401)
      .send({ error: "unauthorized", message: "Connect and sign in with your wallet" });
  }

  return { issue, clear, requireWallet };
}

export type Sessions = ReturnType<typeof createSessions>;
