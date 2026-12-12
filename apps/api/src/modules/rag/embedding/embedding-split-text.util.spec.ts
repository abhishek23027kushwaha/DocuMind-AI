import { splitTextIntoChunks } from './embedding-split-text.util.js';

describe('splitTextIntoChunks', () => {
  it('returns nothing for empty or whitespace-only input', () => {
    expect(splitTextIntoChunks('')).toEqual([]);
    expect(splitTextIntoChunks('   \n\n  \t ')).toEqual([]);
  });

  it('keeps short text as a single chunk without trailing whitespace', () => {
    expect(splitTextIntoChunks('  A single short paragraph.\r\n  ')).toEqual(['A single short paragraph.']);
  });

  it('packs consecutive paragraphs that fit under the limit', () => {
    const text = 'First paragraph.\n\nSecond paragraph.\n\nThird paragraph.';
    expect(splitTextIntoChunks(text, 200, 20)).toEqual([text]);
  });

  it('splits on paragraph boundaries when the next paragraph does not fit', () => {
    const first = 'a'.repeat(60);
    const second = 'b'.repeat(60);
    const chunks = splitTextIntoChunks(`${first}\n\n${second}`, 80, 0);

    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toBe(first);
    expect(chunks[1]).toBe(second);
  });

  it('hard-splits a paragraph longer than the chunk size', () => {
    const chunks = splitTextIntoChunks('x'.repeat(25), 10, 0);

    expect(chunks.length).toBeGreaterThan(1);
    chunks.forEach((chunk) => expect(chunk.length).toBeLessThanOrEqual(10));
    expect(chunks.join('')).toBe('x'.repeat(25));
  });

  it('carries the configured overlap between hard-split chunks', () => {
    const chunks = splitTextIntoChunks('0123456789'.repeat(4), 20, 5);

    expect(chunks.length).toBeGreaterThan(1);
    for (let i = 1; i < chunks.length; i += 1) {
      expect(chunks[i].startsWith(chunks[i - 1].slice(-5))).toBe(true);
    }
  });

  it('never exceeds the chunk size on mixed input', () => {
    const paragraph = 'The quick brown fox jumps over the lazy dog. '.repeat(12);
    const text = [`Short intro.`, paragraph, 'Another short paragraph.', paragraph.repeat(2)].join('\n\n');

    const chunks = splitTextIntoChunks(text, 120, 20);

    expect(chunks.length).toBeGreaterThan(3);
    chunks.forEach((chunk) => {
      expect(chunk.length).toBeLessThanOrEqual(120);
      expect(chunk.trim()).toBe(chunk);
      expect(chunk.length).toBeGreaterThan(0);
    });
  });

  it('defaults to 1200 characters with 200 characters of overlap', () => {
    const chunks = splitTextIntoChunks('y'.repeat(3000));

    expect(chunks.length).toBe(3);
    chunks.forEach((chunk) => expect(chunk.length).toBeLessThanOrEqual(1200));
    expect(chunks[1].startsWith(chunks[0].slice(-200))).toBe(true);
  });

  it('clamps an overlap larger than half the chunk size', () => {
    const chunks = splitTextIntoChunks('z'.repeat(30), 10, 500);

    expect(chunks.length).toBeGreaterThan(1);
    chunks.forEach((chunk) => expect(chunk.length).toBeLessThanOrEqual(10));
  });
});
