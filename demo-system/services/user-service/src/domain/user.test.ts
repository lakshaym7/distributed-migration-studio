import { describe, expect, it } from 'vitest';
import { createUserRequestSchema } from './user.js';

describe('createUserRequestSchema', () => {
  it('accepts a valid name and email', () => {
    const result = createUserRequestSchema.safeParse({
      name: 'Ada Lovelace',
      email: 'ada@example.com',
    });
    expect(result.success).toBe(true);
  });

  it('rejects an empty name', () => {
    expect(createUserRequestSchema.safeParse({ name: '', email: 'ada@example.com' }).success).toBe(
      false,
    );
  });

  it('rejects a malformed email', () => {
    expect(createUserRequestSchema.safeParse({ name: 'Ada', email: 'not-an-email' }).success).toBe(
      false,
    );
  });

  it('rejects a missing field', () => {
    expect(createUserRequestSchema.safeParse({ name: 'Ada' }).success).toBe(false);
  });
});
