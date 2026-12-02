import { z } from 'zod';

export const createUserRequestSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
});
export type CreateUserInput = z.infer<typeof createUserRequestSchema>;

export interface User {
  userId: string;
  /** Deliberately retained (not accountId) — target of a future migration. See demo-system/README.md. */
  customerId: string;
  name: string;
  email: string;
}
