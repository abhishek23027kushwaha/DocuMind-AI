import 'reflect-metadata';
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from './prisma.service.js';
import { RagService } from '../modules/rag/rag.service.js';
import { EmbeddingService } from '../modules/rag/embedding/embedding.service.js';

interface SeedDocument {
  title: string;
  filename: string;
  tags: string[];
  content: string;
}

const CONTENT_BLOCK =
  /### Content to Copy into Knowledge Base:\s*\n```text\n([\s\S]*?)\n```/;

export function parseSampleDocuments(markdown: string): SeedDocument[] {
  const normalized = markdown.replace(/\r\n/g, '\n');
  return normalized
    .split(/\n(?=## 📄 Document )/)
    .slice(1)
    .map((section) => {
      const title = section.match(/\*\*Title\*\*:\s*`([^`]+)`/)?.[1]?.trim() ?? '';
      const filename = section.match(/\*\*Filename\*\*:\s*`([^`]+)`/)?.[1]?.trim() ?? '';
      const rawTags = section.match(/\*\*Tags\*\*:\s*`([^`]+)`/)?.[1] ?? '';
      const content = section.match(CONTENT_BLOCK)?.[1]?.trim() ?? '';
      return {
        title,
        filename: filename || `${title.toLowerCase().replace(/\s+/g, '_')}.txt`,
        tags: rawTags
          .split(',')
          .map((tag) => tag.trim())
          .filter(Boolean),
        content,
      };
    })
    .filter((document) => document.title && document.content);
}

async function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const samplePath = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.resolve(here, '../../../../sample_documents.md');

  const documents = parseSampleDocuments(readFileSync(samplePath, 'utf8'));
  if (!documents.length) {
    throw new Error(`No documents parsed from ${samplePath}`);
  }

  const config = new ConfigService();
  const prisma = new PrismaService();
  const rag = new RagService(prisma, new EmbeddingService(config));
  const seedEmail = process.env.SEED_USER_EMAIL?.trim().toLowerCase() || 'demo@enterprise-rag.local';

  await prisma.$connect();
  try {
    const seedUser = await prisma.user.upsert({
      where: { email: seedEmail },
      update: {},
      create: {
        email: seedEmail,
        name: 'Demo Knowledge Base Owner',
      },
      select: { id: true, email: true },
    });

    await prisma.document.deleteMany({ where: { userId: seedUser.id } });
    console.log(
      `Seeding ${documents.length} documents from ${path.basename(samplePath)} for ${seedUser.email}...`,
    );

    const rows: Array<{ title: string; chunks: number }> = [];
    for (const document of documents) {
      const result = await rag.ingestDocument(
        {
          title: document.title,
          filename: document.filename,
          fileType: 'txt',
          content: document.content,
          metadata: { tags: document.tags, source: path.basename(samplePath) },
        },
        seedUser.id,
      );
      rows.push({ title: result.title, chunks: result.totalChunks });
    }

    const width = Math.max('Document'.length, ...rows.map((row) => row.title.length));
    console.log(`\n${'Document'.padEnd(width)} | Chunks`);
    console.log(`${'-'.repeat(width)}-+-------`);
    for (const row of rows) {
      console.log(`${row.title.padEnd(width)} | ${row.chunks}`);
    }
    const totalChunks = rows.reduce((sum, row) => sum + row.chunks, 0);
    console.log(`\nSeed complete: ${rows.length} documents, ${totalChunks} chunks.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error('Seed failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
