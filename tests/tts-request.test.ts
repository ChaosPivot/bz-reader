import { beforeEach, describe, expect, it, vi } from 'vitest';
import { requestUrl } from 'obsidian';
import { localRequester } from '../src/data/tts-request';

vi.mock('obsidian', () => ({
  requestUrl: vi.fn(),
}));

const requestMock = vi.mocked(requestUrl);

describe('localRequester', () => {
  beforeEach(() => {
    requestMock.mockReset();
    requestMock.mockResolvedValue({
      status: 200,
      arrayBuffer: new ArrayBuffer(2),
      text: 'ok',
    } as never);
  });

  it('透传 url / method / headers / body，并强制 throw:false', async () => {
    const req = {
      url: 'http://127.0.0.1:8765/tts',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"text":"你好"}',
    };
    const res = await localRequester()(req);
    expect(requestMock).toHaveBeenCalledWith({
      url: req.url,
      method: 'POST',
      headers: req.headers,
      body: req.body,
      throw: false,
    });
    expect(res.status).toBe(200);
    expect(res.text).toBe('ok');
    expect(res.arrayBuffer.byteLength).toBe(2);
  });

  it('没有 headers / body 时不带这两个键', async () => {
    await localRequester()({ url: 'http://127.0.0.1:8765/ping', method: 'GET' });
    const arg = requestMock.mock.calls[0][0] as Record<string, unknown>;
    expect(arg).not.toHaveProperty('headers');
    expect(arg).not.toHaveProperty('body');
    expect(arg.throw).toBe(false);
  });

  it('非 2xx 也按返回值返回，不抛异常', async () => {
    requestMock.mockResolvedValue({
      status: 503,
      arrayBuffer: new ArrayBuffer(0),
      text: 'down',
    } as never);
    const res = await localRequester()({ url: 'http://x', method: 'GET' });
    expect(res).toEqual({ status: 503, arrayBuffer: expect.any(ArrayBuffer), text: 'down' });
  });
});