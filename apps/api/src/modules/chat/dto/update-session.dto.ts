import { createZodDto } from 'nestjs-zod';
import { updateSessionSchema } from '@repo/schemas';

export class UpdateSessionDto extends createZodDto(updateSessionSchema) {}
