import { describe, expect, it } from 'vitest';
import { createTroFlowApp } from '../src/server/app.ts';
import { TroFlowStore } from '../src/server/db.ts';

async function getToken(
  app: ReturnType<typeof createTroFlowApp>,
  role: 'LANDLORD' | 'TENANT',
  roomId?: string
): Promise<string> {
  const res = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role, roomId }),
  });
  expect(res.status).toBe(200);
  const data = (await res.json()) as { token: string };
  return data.token;
}

describe('TroFlow Hono REST API & SQLite Store', () => {
  it('exposes health check and OpenAPI 3.1 specification', async () => {
    const store = new TroFlowStore(':memory:');
    const app = createTroFlowApp(store);

    const health = await app.request('/api/health');
    expect(health.status).toBe(200);

    const spec = await app.request('/api/openapi.json');
    expect(spec.status).toBe(200);
    const json = (await spec.json()) as { openapi: string; paths: Record<string, unknown> };
    expect(json.openapi).toBe('3.1.0');
    expect(json.paths['/api/invoices/generate']).toBeDefined();
    store.close();
  });

  it('rejects unauthenticated requests and isolates tenant role strictly to own room', async () => {
    const store = new TroFlowStore(':memory:');
    const app = createTroFlowApp(store);

    const unauth = await app.request('/api/invoices');
    expect(unauth.status).toBe(401);

    const tampered = await app.request('/api/invoices', {
      headers: { Authorization: 'Bearer tampered.token.signature' },
    });
    expect(tampered.status).toBe(401);

    const tenantToken = await getToken(app, 'TENANT', 'room-p201');
    const summaryRes = await app.request('/api/dashboard/summary', {
      headers: { Authorization: `Bearer ${tenantToken}` },
    });
    expect(summaryRes.status).toBe(403);

    const roomsRes = await app.request('/api/rooms', {
      headers: { Authorization: `Bearer ${tenantToken}` },
    });
    expect(roomsRes.status).toBe(200);
    const roomsData = (await roomsRes.json()) as { rooms: Array<{ id: string }> };
    expect(roomsData.rooms).toHaveLength(1);
    expect(roomsData.rooms[0]?.id).toBe('room-p201');

    const invRes = await app.request('/api/invoices', {
      headers: { Authorization: `Bearer ${tenantToken}` },
    });
    const invData = (await invRes.json()) as { invoices: Array<{ roomId: string }> };
    expect(invData.invoices.length).toBeGreaterThanOrEqual(1);
    expect(invData.invoices.every((i) => i.roomId === 'room-p201')).toBe(true);

    const forbiddenGen = await app.request('/api/invoices/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tenantToken}`,
      },
      body: JSON.stringify({
        roomId: 'room-p201',
        billingMonth: '2026-12',
        tariffMode: 'FLAT',
        newElectric: 2300,
        newWater: 185,
      }),
    });
    expect(forbiddenGen.status).toBe(403);
    store.close();
  });

  it('enforces meter validation, 409 idempotency on duplicate monthly invoice, and payment updates', async () => {
    const store = new TroFlowStore(':memory:');
    const app = createTroFlowApp(store);
    const landlordToken = await getToken(app, 'LANDLORD');

    // Regressive electric reading must fail with 400
    const badMeter = await app.request('/api/invoices/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${landlordToken}`,
      },
      body: JSON.stringify({
        roomId: 'room-p201',
        billingMonth: '2026-12',
        tariffMode: 'EVN_TIERED',
        newElectric: 1000,
        newWater: 185,
      }),
    });
    expect(badMeter.status).toBe(400);

    // Valid invoice creation returns 201 with VietQR payload
    const createdRes = await app.request('/api/invoices/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${landlordToken}`,
      },
      body: JSON.stringify({
        roomId: 'room-p201',
        billingMonth: '2026-12',
        tariffMode: 'EVN_TIERED',
        newElectric: 2290,
        newWater: 184,
      }),
    });
    expect(createdRes.status).toBe(201);
    const createdData = (await createdRes.json()) as {
      invoice: { id: string; totalVnd: number; vietQr: { payload: string } };
    };
    expect(createdData.invoice.vietQr.payload).toContain('A000000727');

    // Duplicate invoice for same room & billing month returns 409 Conflict
    const dupRes = await app.request('/api/invoices/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${landlordToken}`,
      },
      body: JSON.stringify({
        roomId: 'room-p201',
        billingMonth: '2026-12',
        tariffMode: 'EVN_TIERED',
        newElectric: 2350,
        newWater: 188,
      }),
    });
    expect(dupRes.status).toBe(409);

    // Record full payment and verify status flips to PAID
    const payRes = await app.request(`/api/invoices/${createdData.invoice.id}/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${landlordToken}`,
      },
      body: JSON.stringify({
        amountVnd: createdData.invoice.totalVnd,
        note: 'Thu tiền phòng qua VietQR',
      }),
    });
    expect(payRes.status).toBe(200);
    const payData = (await payRes.json()) as { invoice: { status: string; paidVnd: number } };
    expect(payData.invoice.status).toBe('PAID');
    expect(payData.invoice.paidVnd).toBe(createdData.invoice.totalVnd);

    const missingPay = await app.request('/api/invoices/inv-missing-999/payments', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${landlordToken}`,
      },
      body: JSON.stringify({ amountVnd: 100000, note: 'Test 404' }),
    });
    expect(missingPay.status).toBe(404);
    store.close();
  });
});
