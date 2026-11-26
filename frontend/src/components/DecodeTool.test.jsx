// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../services/iptvSourcesService', () => ({ default: { decodeText: vi.fn() } }));

// eslint-disable-next-line import/first
import DecodeTool from './DecodeTool';
// eslint-disable-next-line import/first
import iptvSourcesService from '../services/iptvSourcesService';

const INPUT = 'aHR0cHM6Ly9wYXN0ZS5zaC9NcUp2QnF2RiM0U2RXY25iVzh2Nzg0YlNnczlZUWY4ZUQ';
const LINK = 'https://paste.sh/MqJvBqvF#4SdWcnbW8v784bSgs9YQf8eD';
const LIST = 'http://srv.tv:8080/get.php?username=alice&password=one&type=m3u_plus\n\nhttp://srv.tv:8080/get.php?username=bob&password=two&type=m3u_plus';

async function decodeIt(text) {
  fireEvent.change(screen.getByLabelText('Text to decode'), { target: { value: text } });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Decode' })); });
}

describe('DecodeTool', () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it("shows each layer, then the decrypted paste, and sends the paste's text to Bulk Add", async () => {
    iptvSourcesService.decodeText.mockResolvedValue({
      steps: [{ kind: 'base64', text: LINK }], text: LINK, pastes: [{ url: LINK, ok: true, text: LIST }],
    });
    const onSendToBulk = vi.fn();
    render(<DecodeTool onSendToBulk={onSendToBulk} onClose={() => {}} />);
    expect(screen.getByRole('button', { name: 'Decode' }).disabled).toBe(true);

    await decodeIt(INPUT);
    expect(iptvSourcesService.decodeText).toHaveBeenCalledWith(INPUT);
    expect(screen.getByLabelText('Step 1: base64').textContent).toBe(LINK);
    expect(screen.getByText(/decrypted · 2 lines/)).toBeTruthy();
    expect(screen.getByLabelText('Decrypted paste').textContent).toBe(LIST);

    // One way out: the paste. The link it came from isn't offered as well.
    expect(screen.getAllByRole('button', { name: 'Send to Bulk Add' })).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Send to Bulk Add' }));
    expect(onSendToBulk).toHaveBeenCalledWith(LIST);
  });

  it('with no paste in it, the decoded text itself goes to Bulk Add', async () => {
    iptvSourcesService.decodeText.mockResolvedValue({ steps: [{ kind: 'base64', text: LIST }], text: LIST, pastes: [] });
    const onSendToBulk = vi.fn();
    render(<DecodeTool onSendToBulk={onSendToBulk} onClose={() => {}} />);
    await decodeIt('aGVsbG8gd29ybGQ=');
    fireEvent.click(screen.getByRole('button', { name: 'Send to Bulk Add' }));
    expect(onSendToBulk).toHaveBeenCalledWith(LIST);
  });

  it("a paste that can't be opened says why and offers nothing to send", async () => {
    iptvSourcesService.decodeText.mockResolvedValue({
      steps: [{ kind: 'base64', text: LINK }], text: LINK,
      pastes: [{ url: LINK, ok: false, error: 'paste.sh has no such paste (deleted or expired)' }],
    });
    render(<DecodeTool onSendToBulk={() => {}} onClose={() => {}} />);
    await decodeIt(INPUT);
    expect(screen.getByText("Couldn't open this paste: paste.sh has no such paste (deleted or expired)")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Send to Bulk Add' })).toBeNull();
  });

  it("says when there is nothing to decode, and shows the server's reason when the request fails", async () => {
    iptvSourcesService.decodeText.mockResolvedValueOnce({ steps: [], text: 'plain words', pastes: [] });
    render(<DecodeTool onSendToBulk={() => {}} onClose={() => {}} />);
    await decodeIt('plain words');
    expect(screen.getByText(/Nothing to decode/)).toBeTruthy();

    iptvSourcesService.decodeText.mockRejectedValueOnce(
      Object.assign(new Error('Request failed with status code 413'), { response: { data: { error: 'that is too long to decode here' } } }),
    );
    await decodeIt('x'.repeat(10));
    expect(screen.getByRole('alert').textContent).toBe('that is too long to decode here');
    expect(screen.queryByText(/Nothing to decode/)).toBeNull();
  });

  it('while an account is being added, Send to Bulk Add is off and says why', async () => {
    iptvSourcesService.decodeText.mockResolvedValue({ steps: [{ kind: 'base64', text: LIST }], text: LIST, pastes: [] });
    const onSendToBulk = vi.fn();
    render(<DecodeTool onSendToBulk={onSendToBulk} onClose={() => {}} sendBlocked="Wait for the account being added to finish" />);
    await decodeIt('aGVsbG8gd29ybGQ=');
    const send = screen.getByRole('button', { name: 'Send to Bulk Add' });
    expect(send.disabled).toBe(true);
    expect(screen.getByText('Wait for the account being added to finish')).toBeTruthy();
    fireEvent.click(send);
    expect(onSendToBulk).not.toHaveBeenCalled();
  });
});
