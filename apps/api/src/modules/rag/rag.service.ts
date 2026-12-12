import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { EmbeddingService, splitTextIntoChunks } from './embedding/index.js';
import { SearchOptions, IngestDocumentDto } from './dto/index.js';
import { extractPdfText, type UploadedPdfFile } from './pdf-extract.util.js';

export interface RagSearchResult {
  id: string;
  documentId: string;
  title: string;
  content: string;
  chunkIndex: number;
  metadata: Record<string, unknown>;
  similarity: number;
}

@Injectable()
export class RagService {
  private readonly logger = new Logger(RagService.name);

  constructor(
    private prisma: PrismaService,
    private embeddingService: EmbeddingService,
  ) {}

  private assertUserId(userId: string): void {
    if (!userId || !userId.trim()) {
      throw new BadRequestException('Authenticated userId is required.');
    }
  }

  async ingestDocument(dto: IngestDocumentDto, userId: string) {
    this.assertUserId(userId);

    try {
      this.logger.log(`Ingesting document "${dto.title}" for user=${userId}`);

      const chunks = splitTextIntoChunks(dto.content);
      const embeddings = await this.embeddingService.embedDocuments(chunks);
      const metadata = (dto.metadata ?? {}) as Prisma.InputJsonValue;

      const document = await this.prisma.$transaction(async (tx) => {
        const created = await tx.document.create({
          data: {
            userId,
            title: dto.title,
            filename: dto.filename,
            fileType: dto.fileType || 'txt',
            metadata,
          },
        });

        for (let i = 0; i < chunks.length; i++) {
          const chunkText = chunks[i];
          const vector = embeddings[i];
          if (!vector || vector.length === 0) {
            throw new Error(`Failed to generate valid vector embedding for chunk ${i}`);
          }
          const vectorString = `[${vector.join(',')}]`;

          await tx.$executeRaw`
            INSERT INTO "document_chunks" ("id", "documentId", "chunkIndex", "content", "embedding", "metadata", "createdAt")
            VALUES (
              gen_random_uuid()::text,
              ${created.id},
              ${i},
              ${chunkText},
              ${vectorString}::vector,
              ${JSON.stringify(dto.metadata || {})}::jsonb,
              NOW()
            )
          `;
        }

        return created;
      });

      this.logger.log(
        `Successfully ingested ${chunks.length} chunks for document ID: ${document.id}`,
      );

      return {
        documentId: document.id,
        title: document.title,
        totalChunks: chunks.length,
      };
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : 'Unknown ingestion error';
      this.logger.error(`Error occurred while ingesting document: ${message}`);
      throw error;
    }
  }

  async ingestPdf(
    file: UploadedPdfFile,
    userId: string,
    options: { title?: string; tags?: string } = {},
  ) {
    this.assertUserId(userId);
    const { text, totalPages } = await extractPdfText(file.buffer);

    const rawTitle = options.title?.trim() || file.originalname.replace(/\.pdf$/i, '').trim();
    const title = rawTitle.length >= 2 ? rawTitle : 'Uploaded PDF';
    const tags = (options.tags ?? '')
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean);

    const result = await this.ingestDocument(
      {
        title,
        filename: file.originalname,
        fileType: 'pdf',
        content: text,
        metadata: {
          ...(tags.length > 0 ? { tags } : {}),
          totalPages,
        },
      },
      userId,
    );

    return {
      ...result,
      totalPages,
    };
  }

  async listDocuments(userId: string) {
    this.assertUserId(userId);
    return this.prisma.document.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        title: true,
        filename: true,
        fileType: true,
        metadata: true,
        createdAt: true,
        updatedAt: true,
        _count: {
          select: { chunks: true },
        },
      },
    });
  }

  async getDocumentById(documentId: string, userId: string) {
    this.assertUserId(userId);
    const document = await this.prisma.document.findFirst({
      where: { id: documentId, userId },
      include: {
        chunks: {
          orderBy: { chunkIndex: 'asc' },
          select: {
            id: true,
            chunkIndex: true,
            content: true,
            metadata: true,
            createdAt: true,
          },
        },
      },
    });

    if (!document) {
      throw new NotFoundException('Document not found.');
    }

    return document;
  }

  async deleteDocument(documentId: string, userId: string) {
    this.assertUserId(userId);
    const deleted = await this.prisma.document.deleteMany({
      where: { id: documentId, userId },
    });

    if (deleted.count === 0) {
      throw new NotFoundException('Document not found.');
    }

    return { deleted: true, documentId };
  }

  async reindexDocument(documentId: string, userId: string) {
    const document = await this.getDocumentById(documentId, userId);
    if (document.chunks.length === 0) {
      throw new BadRequestException('Document has no chunks to reindex.');
    }

    const embeddings = await this.embeddingService.embedDocuments(
      document.chunks.map((chunk) => chunk.content),
    );

    await this.prisma.$transaction(async (tx) => {
      for (let i = 0; i < document.chunks.length; i++) {
        const chunk = document.chunks[i];
        const vector = embeddings[i];
        if (!chunk || !vector || vector.length === 0) {
          throw new Error(`Failed to generate embedding for chunk ${i}`);
        }
        const vectorString = `[${vector.join(',')}]`;
        await tx.$executeRaw`
          UPDATE "document_chunks"
          SET "embedding" = ${vectorString}::vector
          WHERE "id" = ${chunk.id}
            AND "documentId" = ${document.id}
        `;
      }
    });

    return {
      documentId: document.id,
      title: document.title,
      reindexedChunks: document.chunks.length,
    };
  }

  async hybridSearch(options: SearchOptions, userId: string): Promise<RagSearchResult[]> {
    this.assertUserId(userId);
    const query = options.query?.trim();
    if (!query) {
      throw new BadRequestException('Search query is required.');
    }

    const parsedLimit = Number(options.limit);
    const limit =
      Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(Math.floor(parsedLimit), 50) : 5;

    const queryVector = await this.embeddingService.embedQuery(query);
    if (!queryVector?.length) {
      throw new Error(`Failed to generate a query embedding for: "${query}"`);
    }
    const vectorString = `[${queryVector.join(',')}]`;

    const rows = await this.prisma.$queryRaw<
      Array<Omit<RagSearchResult, 'similarity'> & { similarity: number | string }>
    >`
      SELECT
        dc.id,
        dc."documentId",
        d.title,
        dc.content,
        dc."chunkIndex",
        dc.metadata,
        1 - (dc.embedding <=> ${vectorString}::vector) AS similarity
      FROM "document_chunks" dc
      JOIN "documents" d ON d.id = dc."documentId"
      WHERE dc.embedding IS NOT NULL
        AND d."userId" = ${userId}
      ORDER BY dc.embedding <=> ${vectorString}::vector
      LIMIT ${limit};
    `;

    const results = rows.map((row) => ({ ...row, similarity: Number(row.similarity) }));
    this.logger.log(
      `Vector search returned ${results.length} chunks for user=${userId}, query="${query}"`,
    );
    return results;
  }
}
