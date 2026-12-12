import { BadRequestException } from '@nestjs/common';
import { extractText } from 'unpdf';

export interface ExtractedPdfResult {
  text: string;
  totalPages: number;
}

export interface UploadedPdfFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

const PDF_MAGIC_HEADER = '%PDF-';

/**
 * Extracts normalized plain text from an uploaded PDF buffer.
 */
export async function extractPdfText(buffer: Buffer): Promise<ExtractedPdfResult> {
  if (!buffer || buffer.length < PDF_MAGIC_HEADER.length) {
    throw new BadRequestException('Uploaded PDF file is empty or invalid.');
  }

  const header = buffer.subarray(0, PDF_MAGIC_HEADER.length).toString('ascii');
  if (header !== PDF_MAGIC_HEADER) {
    throw new BadRequestException('Uploaded file is not a valid PDF document.');
  }

  let result: { totalPages: number; text: string };
  try {
    result = await extractText(new Uint8Array(buffer), { mergePages: true });
  } catch (error: any) {
    throw new BadRequestException(
      `Failed to parse PDF document: ${error?.message ?? 'unknown error'}`,
    );
  }

  const normalizedText = result.text.replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim();
  if (normalizedText.length < 10) {
    throw new BadRequestException(
      'Could not extract enough readable text from this PDF. Scanned/image-only PDFs are not supported.',
    );
  }

  return {
    text: normalizedText,
    totalPages: result.totalPages,
  };
}
