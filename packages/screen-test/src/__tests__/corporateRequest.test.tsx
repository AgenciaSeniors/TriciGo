import { expect, it } from 'vitest';
import { companyApplicant, companyRequestServer } from '../corporateRequest';

const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';

it('distinguishes a replay, changed details and a new intent in the keyed fake contract', async () => {
  const { backend, committed } = await companyRequestServer('after');
  const submit = (id: string, name = 'Empresa de prueba') =>
    backend.client.rpc('submit_corporate_client_request_keyed', {
      p_expected_user_id: companyApplicant, p_request_id: id, p_name: name,
    });
  const lost = await submit(first);
  expect(lost.error).toBeTruthy();
  expect(committed).toHaveLength(1);
  const replay = await submit(first);
  expect(replay.error).toBeNull();
  expect(replay.data.id).toBe(committed[0]);
  expect(committed).toHaveLength(1);
  const changed = await submit(first, 'Otra empresa');
  expect(changed.error?.details).toBe('corporate_request_key_conflict');
  expect(committed).toHaveLength(1);
  const fresh = await submit(second);
  expect(fresh.error).toBeNull();
  expect(fresh.data.id).not.toBe(replay.data.id);
  expect(committed).toHaveLength(2);
});

it('answers the receipt lookup only for the owner who sent the key', async () => {
  const { backend } = await companyRequestServer('after');
  await backend.client.rpc('submit_corporate_client_request_keyed', {
    p_expected_user_id: companyApplicant, p_request_id: first, p_name: 'Empresa de prueba',
  });
  const own = await backend.client.rpc('get_corporate_client_request_receipt', { p_request_id: first });
  expect(own.data).toMatchObject({ account_id: 'synthetic-company-1' });
  await backend.signIn({ id: '00000000-0000-4000-8000-000000000274' });
  const other = await backend.client.rpc('get_corporate_client_request_receipt', { p_request_id: first });
  expect(other.data).toBeNull();
});

it('keeps counting one account per call on the unkeyed 00791 path', async () => {
  const { backend, committed } = await companyRequestServer('none');
  await backend.client.rpc('submit_corporate_client_request', { p_expected_user_id: companyApplicant });
  await backend.client.rpc('submit_corporate_client_request', { p_expected_user_id: companyApplicant });
  expect(committed).toHaveLength(2);
});
