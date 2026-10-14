import "server-only";

import NextAuth from "next-auth";
import GitHub from "next-auth/providers/github";

import { roleForLogin } from "./actor";

function githubLogin(profile: unknown): string | null {
  if (typeof profile === "object" && profile !== null && "login" in profile) {
    const login = (profile as { login: unknown }).login;
    return typeof login === "string" ? login : null;
  }
  return null;
}

/**
 * Auth.js v5 with GitHub. JWT sessions (no user table). Only logins on the
 * PATCHDESK_*_LOGINS allowlists may sign in; the role itself is re-derived
 * from the allowlists on every request in `getActor()`.
 */
export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [GitHub],
  session: { strategy: "jwt" },
  pages: { signIn: "/signin" },
  callbacks: {
    signIn({ profile }) {
      const login = githubLogin(profile);
      return login !== null && roleForLogin(login) !== null;
    },
    jwt({ token, profile }) {
      const login = githubLogin(profile);
      if (login) {
        token["login"] = login;
      }
      return token;
    },
    session({ session, token }) {
      const login = token["login"];
      return { ...session, login: typeof login === "string" ? login : undefined };
    },
  },
});
