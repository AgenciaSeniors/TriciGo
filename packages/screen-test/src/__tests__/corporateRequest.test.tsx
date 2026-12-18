import { expect, it } from 'vitest';
import { companyApplicant, companyRequestServer } from '../corporateRequest';

it('distinguishes a replay, changed details and a new intent in the proposed fake contract', async () => {
  const { backend, committed } = await companyRequestServer('after');
  const submit = (id: string, name = 'Empresa de prueba') =>
    backend.client.rpc('submit_corporate_client_request_v2', {
      p_expected_user_id: companyApplicant, p_request_id: id, p_name: name,
    });
  const lost = await submit('first');
  expect(lost.error).toBeTruthy();
  expect(committed).toHaveLength(1);
  const replay = await submit('first');
  expect(replay.error).toBeNull();
  expect(replay.data.id).toBe(committed[0]);
  expect(committed).toHaveLength(1);
  const changed = await submit('first', 'Otra empresa');
  expect(changed.status).toBe(409);
  expect(committed).toHaveLength(1);
  const second = await submit('second');
  expect(second.error).toBeNull();
  expect(second.data.id).not.toBe(replay.data.id);
  expect(committed).toHaveLength(2);
});
