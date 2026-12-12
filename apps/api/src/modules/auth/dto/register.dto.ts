import { createZodDto } from 'nestjs-zod';
import { registerSchema } from '@repo/schemas';

export class RegisterDto extends createZodDto(registerSchema) {}
