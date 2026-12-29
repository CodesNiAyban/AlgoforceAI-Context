export { };

// Create a type for the roles
export type Roles = "admin" | "user" | "janus";

declare global {
  interface CustomJwtSessionClaims {
    metadata: {
      role?: Roles
    };
  }
}