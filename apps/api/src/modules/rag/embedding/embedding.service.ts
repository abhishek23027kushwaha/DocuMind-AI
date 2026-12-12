import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenerativeAIEmbeddings } from '@langchain/google-genai';

const DEFAULT_EMBEDDING_MODEL = 'gemini-embedding-001';
const DEFAULT_EMBEDDING_DIMENSIONS = 768;

@Injectable()
export class EmbeddingService {
  private readonly logger = new Logger(EmbeddingService.name);
  private readonly embeddingsModel: GoogleGenerativeAIEmbeddings | null;
  private readonly allowFallback: boolean;
  private readonly dimensions: number;

  constructor(private readonly configService: ConfigService) {
    const apiKey = this.configService.get<string>('GEMINI_API_KEY');
    this.allowFallback = this.configService.get<string>('ALLOW_EMBEDDING_FALLBACK') === 'true';
    this.dimensions = Number(
      this.configService.get<string>('EMBEDDING_DIMENSIONS') ?? DEFAULT_EMBEDDING_DIMENSIONS,
    );
    const model =
      this.configService.get<string>('GEMINI_EMBEDDING_MODEL') ?? DEFAULT_EMBEDDING_MODEL;

    if (apiKey && apiKey !== 'your_google_gemini_api_key_here') {
      this.embeddingsModel = new GoogleGenerativeAIEmbeddings({
        apiKey,
        model,
        outputDimensionality: this.dimensions,
      });
      this.logger.log(`Gemini embeddings ready (${model}, ${this.dimensions} dims).`);
    } else {
      this.embeddingsModel = null;
      this.logger.warn(
        this.allowFallback
          ? 'GEMINI_API_KEY is not configured; deterministic fallback embeddings are enabled.'
          : 'GEMINI_API_KEY is not configured; embedding requests will fail. Set ALLOW_EMBEDDING_FALLBACK=true only for offline testing.',
      );
    }
  }

  private fallbackOrThrow(text: string, reason: string): number[] {
    if (!this.allowFallback) {
      throw new Error(
        `Gemini embeddings unavailable (${reason}). Configure GEMINI_API_KEY or set ALLOW_EMBEDDING_FALLBACK=true for offline testing.`,
      );
    }
    this.logger.warn(`Using deterministic fallback embedding (${reason}).`);
    return this.generateFallbackEmbedding(text, this.dimensions);
  }

  private generateFallbackEmbedding(text: string, dimensions = this.dimensions): number[] {
    let hash = 0;
    for (let i = 0; i < text.length; i++) {
      hash = (hash << 5) - hash + text.charCodeAt(i);
      hash |= 0;
    }
    const vector: number[] = [];
    for (let i = 0; i < dimensions; i++) {
      vector.push(Number(Math.sin(hash + i * 0.1).toFixed(6)));
    }
    return vector;
  }

  async embedQuery(text: string): Promise<number[]> {
    if (!this.embeddingsModel) {
      return this.fallbackOrThrow(text, 'model not configured');
    }
    try {
      const embedding = await this.embeddingsModel.embedQuery(text);
      if (embedding?.length === this.dimensions) {
        return embedding;
      }
      return this.fallbackOrThrow(text, `unexpected embedding size ${embedding?.length ?? 0}`);
    } catch (error: any) {
      return this.fallbackOrThrow(text, `request failed: ${error?.message ?? 'unknown error'}`);
    }
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    if (!this.embeddingsModel) {
      return texts.map((text) => this.fallbackOrThrow(text, 'model not configured'));
    }
    try {
      const embeddings = await this.embeddingsModel.embedDocuments(texts);
      const valid =
        embeddings.length === texts.length &&
        embeddings.every((embedding) => embedding.length === this.dimensions);
      if (valid) {
        this.logger.log(`Embedded ${texts.length} chunks (${this.dimensions} dims).`);
        return embeddings;
      }
      return texts.map((text) => this.fallbackOrThrow(text, 'unexpected embedding size'));
    } catch (error: any) {
      return texts.map((text) =>
        this.fallbackOrThrow(text, `request failed: ${error?.message ?? 'unknown error'}`),
      );
    }
  }
}
