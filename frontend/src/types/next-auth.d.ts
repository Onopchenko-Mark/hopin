// An import makes this file a module, so the blocks below augment the
// next-auth types instead of replacing them
import "next-auth";

declare module "next-auth" {
  interface Session {
    userId: string;
    accessToken: string;
  }

  interface User {
    id: string;
    accessToken: string;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id?: string;
    userId?: string;
    email?: string;
    accessToken?: string;
  }
}
