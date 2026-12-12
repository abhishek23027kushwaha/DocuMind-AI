import { BadRequestException } from '@nestjs/common';
import { extractPdfText } from './pdf-extract.util.js';

function buildSamplePdfBuffer(text: string): Buffer {
  const escaped = text.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'utf8')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'utf8');
}

describe('extractPdfText', () => {
  it('rejects empty buffers', async () => {
    await expect(extractPdfText(Buffer.alloc(0))).rejects.toThrow(BadRequestException);
  });

  it('rejects non-PDF files', async () => {
    await expect(extractPdfText(Buffer.from('plain text file'))).rejects.toThrow(
      BadRequestException,
    );
  });

  it('extracts text and page count from a valid PDF', async () => {
    const pdfBuffer = buildSamplePdfBuffer('Enterprise RAG knowledge base PDF test content.');
    const result = await extractPdfText(pdfBuffer);

    expect(result.totalPages).toBe(1);
    expect(result.text).toContain('Enterprise RAG knowledge base PDF test content.');
  });
});
