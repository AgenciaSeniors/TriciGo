import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// uploadMemberLicense sends the file to the storage-upload Edge Function and
// then points fleet_members.license_doc_path at it. The EF refuses to replace
// anything under fleet-docs/ (supabase/functions/_shared/fleet-docs.ts), so
// each upload has to land on a name of its own. The browser's upload gives the
// same errors as the phone's, so the web says why a licence was not taken (TG-18).
const invoke = vi.fn();
const eq = vi.fn();
const select = vi.fn();
const update = vi.fn();
const from = vi.fn();

vi.mock('../../client', () => ({
  getSupabaseClient: () => ({ from, functions: { invoke } }),
}));

// Import after the mock is set up.
import { fleetService } from '../fleet.service';

const CORP = '00000000-0000-4000-8000-0000000000c1';
const MEMBER = '00000000-0000-4000-8000-000000000201';

function upload() {
  return fleetService.uploadMemberLicense({
    fleet_member_id: MEMBER,
    corporate_account_id: CORP,
    file: new Blob(['licence scan'], { type: 'image/jpeg' }),
    file_name: 'licencia.jpg',
    mime_type: 'image/jpeg',
  });
}

/** The multipart form of the n-th call to storage-upload. */
function sentForm(n = 0): FormData {
  const [name, options] = invoke.mock.calls[n] as [string, { body: FormData }];
  expect(name).toBe('storage-upload');
  return options.body;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-09-27T12:00:00.000Z'));
  invoke.mockResolvedValue({ data: { ok: true }, error: null });
  // The row as the server left it.
  select.mockImplementation(async () => ({ data: [{ id: MEMBER, status: 'pending_review', ...update.mock.lastCall![0] }], error: null }));
  eq.mockReturnValue({ select });
  update.mockReturnValue({ eq });
  from.mockReturnValue({ update });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('fleetService.uploadMemberLicense', () => {
  it('never asks storage-upload to replace an existing file', async () => {
    await upload();
    expect(sentForm().get('upsert')).toBe('false');
  });

  it('gives every upload a name of its own inside the member folder', async () => {
    const first = await upload();
    vi.setSystemTime(new Date('2026-09-27T12:00:05.000Z'));
    const second = await upload();

    expect(first.storage_path).toBe(`fleet-docs/${CORP}/${MEMBER}/1790510400000-licencia.jpg`);
    expect(second.storage_path).toBe(`fleet-docs/${CORP}/${MEMBER}/1790510405000-licencia.jpg`);
    expect(sentForm(0).get('path')).toBe(first.storage_path);
    expect(sentForm(1).get('path')).toBe(second.storage_path);
  });

  it("cleans the picker's name in the key (TG-25: storage-upload refuses a key the URL rewrites)", async () => {
    const { storage_path } = await fleetService.uploadMemberLicense({
      fleet_member_id: MEMBER,
      corporate_account_id: CORP,
      file: new Blob(['licence scan'], { type: 'image/jpeg' }),
      file_name: 'Licencia #2 .jpg',
      mime_type: 'image/jpeg',
    });
    expect(storage_path).toBe(`fleet-docs/${CORP}/${MEMBER}/1790510400000-Licencia_2_.jpg`);
    expect(sentForm().get('path')).toBe(storage_path);
  });

  it('points license_doc_path at the file it just uploaded', async () => {
    const { storage_path } = await upload();
    expect(from).toHaveBeenCalledWith('fleet_members');
    expect(update).toHaveBeenCalledWith({ license_doc_path: storage_path });
    expect(eq).toHaveBeenCalledWith('id', MEMBER);
  });

  it('leaves license_doc_path alone when storage-upload refuses the file', async () => {
    invoke.mockResolvedValueOnce({
      data: null,
      error: new Error('Edge Function returned a non-2xx status code'),
    });
    await expect(upload()).rejects.toMatchObject({ code: 'UPLOAD_FAILED' });
    expect(update).not.toHaveBeenCalled();
  });

  it('sends the file with its name and its type', async () => {
    await upload();
    const file = sentForm().get('file') as File;
    expect(file.name).toBe('licencia.jpg');
    expect(await file.text()).toBe('licence scan');
    expect(sentForm().get('contentType')).toBe('image/jpeg');
  });

  it('says that the driver was already reviewed, and saves nothing', async () => {
    const context = new Response(JSON.stringify({ error: 'member_reviewed' }), { status: 409 });
    invoke.mockResolvedValueOnce({ data: null, error: Object.assign(new Error('non-2xx'), { name: 'FunctionsHttpError', context }) });
    await expect(upload()).rejects.toMatchObject({ code: 'FLEET_MEMBER_REVIEWED' });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
  });

  it('a retry that finds the file of the first try is a success', async () => {
    const context = new Response(JSON.stringify({ error: 'upload_failed', reason: 'The resource already exists' }), { status: 409 });
    invoke.mockResolvedValueOnce({ data: null, error: Object.assign(new Error('non-2xx'), { name: 'FunctionsHttpError', context }) });
    const { storage_path } = await upload();
    expect(update).toHaveBeenCalledWith({ license_doc_path: storage_path });
  });

  // 00600 puts the reviewed licence back and answers OK: the review landed after the upload.
  it.each([null, 'fleet-docs/a/b/before.jpg'])('is not saved when the row kept %s because TriciGo reviewed the driver meanwhile', async (kept) => {
    select.mockResolvedValueOnce({ data: [{ id: MEMBER, status: 'approved', license_doc_path: kept }], error: null });
    await expect(upload()).rejects.toMatchObject({ code: 'FLEET_MEMBER_REVIEWED' });
  });

  it('is an error when a driver still in review kept another path', async () => {
    select.mockResolvedValueOnce({ data: [{ id: MEMBER, status: 'pending_review', license_doc_path: null }], error: null });
    await expect(upload()).rejects.toMatchObject({ code: 'FLEET_LICENSE_NOT_SAVED' });
  });

  it('is an error when no row took the path, never a silent success', async () => {
    select.mockResolvedValueOnce({ data: [], error: null });
    await expect(upload()).rejects.toMatchObject({ code: 'FLEET_LICENSE_NOT_SAVED' });
  });
});
