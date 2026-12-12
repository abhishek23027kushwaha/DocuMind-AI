import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Logger,
  Param,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { RagService } from './rag.service.js';
import { IngestDocumentDto } from './dto/index.js';
import { type UploadedPdfFile } from './pdf-extract.util.js';
import { ZodValidationPipe } from 'nestjs-zod';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { CurrentUser } from '../auth/current-user.decorator.js';
import type { AuthenticatedUser } from '../auth/auth.types.js';

const MAX_PDF_BYTES = 10 * 1024 * 1024;

@Controller('rag')
@UseGuards(JwtAuthGuard)
export class RagController {
  private readonly logger = new Logger(RagController.name);
  constructor(private readonly ragService: RagService) {}

  @Post('ingest')
  async ingest(
    @Body(ZodValidationPipe) dto: IngestDocumentDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    this.logger.log(`Received ingest request for document: "${dto.title}" (user=${user.id})`);
    return await this.ragService.ingestDocument(dto, user.id);
  }

  @Post('ingest/pdf')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_PDF_BYTES },
    }),
  )
  async ingestPdf(
    @UploadedFile() file: UploadedPdfFile | undefined,
    @CurrentUser() user: AuthenticatedUser,
    @Body('title') title?: string,
    @Body('tags') tags?: string,
  ) {
    if (!file) {
      throw new BadRequestException('PDF file is required.');
    }

    const isPdfMime = file.mimetype === 'application/pdf';
    const isPdfExt = file.originalname.toLowerCase().endsWith('.pdf');
    if (!isPdfMime && !isPdfExt) {
      throw new BadRequestException('Only PDF (.pdf) files are supported.');
    }

    this.logger.log(
      `Received PDF ingest request: "${file.originalname}" (${file.size} bytes, user=${user.id})`,
    );
    return await this.ragService.ingestPdf(file, user.id, { title, tags });
  }

  @Get('search')
  async search(
    @CurrentUser() user: AuthenticatedUser,
    @Query('query') query?: string,
    @Query('limit') limit?: string,
  ) {
    if (!query?.trim()) {
      throw new BadRequestException('Query parameter is required.');
    }
    const parsedLimit = limit ? Number(limit) : 5;
    this.logger.log(
      `Received search request with query: "${query}" and limit: ${limit ?? '5'} (user=${user.id})`,
    );
    return await this.ragService.hybridSearch({ query: query.trim(), limit: parsedLimit }, user.id);
  }

  @Get('documents')
  async listDocuments(@CurrentUser() user: AuthenticatedUser) {
    return await this.ragService.listDocuments(user.id);
  }

  @Get('documents/:id')
  async getDocument(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return await this.ragService.getDocumentById(id, user.id);
  }

  @Delete('documents/:id')
  async deleteDocument(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return await this.ragService.deleteDocument(id, user.id);
  }

  @Post('documents/:id/reindex')
  async reindexDocument(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return await this.ragService.reindexDocument(id, user.id);
  }
}
