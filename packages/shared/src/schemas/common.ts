import { z } from 'zod';
import type { ErrorCode } from '../errors/codes.js';

export const ErrorResponse = z.object({
  error: z.object({
    code: z.string() as z.ZodType<ErrorCode | (string & {})>,
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ErrorResponse = z.infer<typeof ErrorResponse>;
