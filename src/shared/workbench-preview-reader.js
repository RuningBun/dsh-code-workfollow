// Read consecutive pages from one file version, with bounded memory and cancellation.
export async function readWorkbenchPreview(read, sessionId, path, signal, onPage, maxChars = 2_000_000) {
  let offset = 1, version, text = '', hasLines = false;
  for (;;) {
    const result = await read(sessionId, path, { offset, limit: 200 }, signal);
    if (signal.aborted) return;
    if (!result?.ok) throw Error(result?.error?.message || '文件读取失败。');
    const page = result.value;
    if (!page || typeof page.text !== 'string' || !Number.isSafeInteger(page.lines) || page.lines < 0 || page.offset !== offset || typeof page.eof !== 'boolean' || typeof page.version !== 'string') throw Error('文件读取结果格式不受支持。');
    if (version !== undefined && version !== page.version) throw Error('读取期间文件已变化，请关闭并重新打开预览。');
    version = page.version;
    const next = text + (hasLines && page.lines ? '\n' : '') + page.text;
    if (next.length > maxChars) {
      onPage({ text: next.slice(0, maxChars), done: true, notice: '文件过大，仅显示前 200 万个字符。' });
      return;
    }
    text = next;
    hasLines ||= page.lines > 0;
    onPage({ text, done: page.eof, notice: '' });
    if (page.eof) return;
    if (page.lines === 0) throw Error('文件读取未前进，预览不完整。');
    offset += page.lines;
  }
}
