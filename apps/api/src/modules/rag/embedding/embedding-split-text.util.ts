const DEFAULT_CHUNK_SIZE = 1200;
const DEFAULT_OVERLAP = 200;

function hardSplit(block: string, chunkSize: number, overlap: number): string[] {
  const parts: string[] = [];
  let start = 0;
  while (start < block.length) {
    const end = Math.min(start + chunkSize, block.length);
    const part = block.slice(start, end).trim();
    if (part) parts.push(part);
    if (end === block.length) break;
    start = end - overlap;
  }
  return parts;
}

/**
 * Splits text on paragraph boundaries when possible, falling back to a
 * sliding window for blocks longer than `chunkSize`.
 */
export function splitTextIntoChunks(
  text: string,
  chunkSize = DEFAULT_CHUNK_SIZE,
  overlap = DEFAULT_OVERLAP,
): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const size = Math.max(1, Math.floor(chunkSize));
  const safeOverlap = Math.min(Math.max(Math.floor(overlap), 0), Math.floor(size / 2));
  const paragraphs = normalized
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = '';

  const flush = () => {
    const value = current.trim();
    if (value) chunks.push(value);
    current = '';
  };

  for (const paragraph of paragraphs) {
    if (paragraph.length > size) {
      flush();
      chunks.push(...hardSplit(paragraph, size, safeOverlap));
      continue;
    }

    if (!current) {
      current = paragraph;
      continue;
    }

    if (current.length + 2 + paragraph.length <= size) {
      current += `\n\n${paragraph}`;
      continue;
    }

    const tail = safeOverlap > 0 ? current.slice(-safeOverlap) : '';
    flush();
    current = tail ? `${tail}\n\n${paragraph}` : paragraph;

    if (current.length > size) {
      const parts = hardSplit(current, size, safeOverlap);
      current = parts.pop() ?? '';
      chunks.push(...parts);
    }
  }

  flush();
  return chunks;
}
